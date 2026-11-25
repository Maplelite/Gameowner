import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { sql } from 'drizzle-orm';
import {
  coreEvents,
  z,
  type Caller,
  type ModuleContext,
  type ModuleDefinition,
  type ModuleManifest,
  type SettingsInfo,
} from '@mmorpg/sdk';
import {
  SERVER_RESTART,
  serverConfigSchema,
  serverSettingsProblems,
  serverSettingsSchema,
  type ServerConfig,
  type ServerConfigInput,
  type ServerSettings,
} from './config.js';
import {
  HUD_STRINGS,
  INSTALL_STRINGS,
  SERVER_ROLE_STRINGS,
  SETTINGS_STRINGS,
  UPDATE_STRINGS,
} from '@mmorpg/shared';
import { CoreContent } from './content/registry.js';
import { coreMigrations } from './db/core-migrations.js';
import { CorePersistence } from './db/persistence.js';
import { coreModuleVersions } from './db/schema.js';
import { ComponentRegistry, EntityIds } from './ecs.js';
import { CoreEventBus } from './events.js';
import { CoreInterest } from './interest.js';
import { CoreLogger, type LogSink } from './logger.js';
import { MetricsRegistry } from './metrics.js';
import { ModuleLoadError, parseManifest, planModules, type PlannedModule } from './modules/plan.js';
import { CoreAuth } from './net/auth.js';
import { CoreHttp } from './net/http.js';
import {
  gameFactsFrom,
  gameLinkFrom,
  registerHub,
  registerHubLink,
  sendEventToGame,
  HUB_EVENTS,
  type GameFacts,
  type GameLink,
} from './net/hub.js';
import { checkWebApps, serveWebApps, type WebApp } from './net/static.js';
import { painterApp, painterDirOf, registerPainter } from './net/painter.js';
import {
  PLAY_PREFIX,
  registerSite,
  SITE_SETTINGS,
  siteApp,
  siteDirOf,
  siteSettingsSchema,
  type SiteHost,
  type SiteSettings,
  EXPORT_HIDDEN,
} from './net/site.js';
import { CoreTransport } from './net/transport.js';
import { panelAddress, panelControl, type ServerControl } from './net/server-control.js';
import { registerSiteServer, type SiteServerHost } from './net/site-server.js';
import { Ownership } from './owner.js';
import { CorePermissions } from './platform/permissions.js';
import { CoreResetClock } from './platform/reset-clock.js';
import { CoreConfigAdmin, refusedConfig, SERVER_GROUP } from './platform/config-admin.js';
import { merge } from './platform/config-values.js';
import { CoreSecrets } from './platform/secrets.js';
import { CoreAudit, CoreJobs, CoreMailer, CoreSettings } from './platform/services.js';
import { CoreSessionRegistry } from './platform/sessions.js';
import { CoreAssets } from './platform/assets.js';
import { CoreStrings } from './platform/strings.js';
import { CoreTransfer, refusedTransfer } from './platform/transfer.js';
import { CoreCommands } from './registries/commands.js';
import { CoreConditions } from './registries/conditions.js';
import { CoreEffects } from './registries/effects.js';
import { CoreExpressionEngine } from './registries/expressions.js';
import { CoreTriggers } from './registries/triggers.js';
import { registerLocalAdmin } from './local-admin.js';
import { localSecrets } from './local-secrets.js';
import { TickScheduler } from './scheduler.js';
import { CoreSpaces } from './spaces.js';

/** Seeding a new game: one process at a time (beside the migration and publish locks). */
const SEED_LOCK = 0x6d6d73;

interface LoadedModule {
  def: ModuleDefinition;
  manifest: ModuleManifest;
  ctx: ModuleContext;
  api: object | undefined;
  started: boolean;
}

export interface ServerOptions {
  /** The config from the environment (configFromEnv). */
  config: ServerConfigInput;
  /**
   * The server settings saved in the settings screen, over `config` (B4.2c): read before
   * the server is built with readSavedConfig, since some apply only at start.
   */
  saved?: Record<string, unknown>;
  modules?: ModuleDefinition[];
  logSink?: LogSink;
}

/** The server settings that apply at once when saved; the rest wait for a restart. */
const liveOf = (s: ServerSettings) => ({
  minClientBuild: s.minClientBuild,
  handshakeTimeoutMs: s.handshakeTimeoutMs,
  connectionTimeoutMs: s.connectionTimeoutMs,
  maxViolations: s.maxViolations,
  flagViolations: s.flagViolations,
  violationDecayPerSecond: s.violationDecayPerSecond,
  defaultRateLimit: s.defaultRateLimit,
  connectionRateLimit: s.connectionRateLimit,
  connectRateLimit: s.connectRateLimit,
  maxConnectionsPerAddress: s.maxConnectionsPerAddress,
});

const CORE_STRINGS: Record<string, string> = {
  'core.disconnect.shutdown': 'The server is restarting. Please reconnect in a moment.',
  'core.disconnect.client_outdated': 'A new version is available. Please update the game.',
  'core.disconnect.protocol_violation': 'Disconnected: invalid network traffic.',
  'core.disconnect.protocol_mismatch': 'This client is not compatible with the server.',
  'core.disconnect.handshake_timeout': 'Connection timed out.',
  'core.disconnect.handshake_required': 'Connection rejected.',
  'core.disconnect.bad_handshake': 'Connection rejected.',
  'core.disconnect.auth_failed': 'Login failed.',
  'core.disconnect.maintenance': 'The server is down for maintenance. Please try again later.',
  'core.disconnect.server_busy': 'The server is busy. Please try again in a moment.',
  'core.disconnect.logins_closed': 'The server is not accepting logins right now.',
  'core.disconnect.too_many_connections':
    'Too many connections from your network. Try again in a moment.',
  'core.disconnect.timed_out': 'The connection was lost.',
  'core.http.rate_limited': 'Too many requests. Try again in a moment.',
  ...UPDATE_STRINGS,
  ...INSTALL_STRINGS,
  ...SERVER_ROLE_STRINGS,
  ...SETTINGS_STRINGS,
  ...HUD_STRINGS,
};

/**
 * The kernel (design 2.9.1). It knows nothing about maps, characters, combat or items.
 * With zero modules it boots, accepts connections, and does nothing else.
 */
export class Server {
  readonly config: ServerConfig;
  readonly log: CoreLogger;
  readonly ownership = new Ownership();
  readonly metrics = new MetricsRegistry();
  readonly events: CoreEventBus;
  readonly components = new ComponentRegistry();
  readonly entityIds = new EntityIds();
  readonly db: CorePersistence;
  readonly content: CoreContent;
  readonly spaces: CoreSpaces;
  readonly scheduler: TickScheduler;
  readonly transport: CoreTransport;
  readonly interest: CoreInterest;
  readonly http: CoreHttp;
  readonly auth: CoreAuth;
  readonly permissions: CorePermissions;
  readonly audit: CoreAudit;
  readonly commands: CoreCommands;
  readonly expressions: CoreExpressionEngine;
  readonly conditions: CoreConditions;
  readonly effects: CoreEffects;
  readonly triggers: CoreTriggers;
  readonly resetClock: CoreResetClock;
  readonly sessions: CoreSessionRegistry;
  readonly strings: CoreStrings;
  readonly settings: CoreSettings;
  readonly secrets: CoreSecrets;
  /** All configuration, for the settings screen (B4.2c). */
  readonly configAdmin: CoreConfigAdmin;
  readonly jobs: CoreJobs;
  readonly mailer: CoreMailer;
  readonly assets: CoreAssets;
  /** A whole game between servers (B4.8b). */
  readonly transfer: CoreTransfer;
  /** The server settings in effect now: the live ones change when saved. */
  private live: ServerSettings;
  /** A saved server config that did not fit, reported once the log exists. */
  private readonly savedProblem: string | undefined;
  /** A hub's view of the game: where it is, and what it says about itself (W0s2). */
  private readonly startedAt = new Date().toISOString();
  private hubLink?: GameLink;
  private hubFacts?: { get(): Promise<GameFacts | null> };

  private unwatchServer: (() => void) | undefined;

  private readonly loaded = new Map<string, LoadedModule>();
  private readonly started = new Set<
    'sessions' | 'reset-clock' | 'write-behind' | 'http' | 'transport'
  >();
  private stopped = false;
  private readonly initialModules: ModuleDefinition[];
  private running = false;
  private address: { host: string; port: number } | undefined;

  constructor(options: ServerOptions) {
    const env = serverConfigSchema.parse(options.config);
    const fromEnv = serverSettingsSchema.parse(env);
    let settings = fromEnv;
    if (options.saved) {
      const saved = serverSettingsSchema.safeParse(
        merge(serverSettingsSchema, fromEnv, options.saved),
      );
      // Saved values that would stop the server from starting are not used (the screen
      // refuses them; a hand-made row could still hold them).
      const envProblems = new Set(serverSettingsProblems(fromEnv).map((p) => p.path));
      const problems = saved.success
        ? serverSettingsProblems(saved.data).filter((p) => !envProblems.has(p.path))
        : saved.error.issues.map((i) => ({ path: i.path.join('.') }));
      if (saved.success && problems.length === 0) settings = saved.data;
      else this.savedProblem = problems.map((p) => p.path).join(', ');
    }
    this.config = serverConfigSchema.parse({ ...env, ...settings });
    this.live = structuredClone(settings);
    const c = this.config;
    this.initialModules = options.modules ?? [];
    this.log = new CoreLogger('core', c.logLevel, options.logSink);
    this.events = new CoreEventBus(this.log.child('events'), this.ownership);
    this.db = new CorePersistence(c.databaseUrl, this.log.child('db'), c.writeBehindMs);
    this.db.setMigrations('core', coreMigrations);
    this.content = new CoreContent(
      this.db,
      c.gameId,
      this.events,
      this.log.child('content'),
      this.ownership,
    );
    this.spaces = new CoreSpaces(this.entityIds, () => this.content.activeVersion);
    this.spaces.onCreate.push((s) =>
      this.events.emit(coreEvents.spaceCreated.name, { spaceId: s.id, kind: s.kind }),
    );
    this.spaces.onDestroy.push((s) =>
      this.events.emit(coreEvents.spaceDestroyed.name, { spaceId: s.id, kind: s.kind }),
    );
    this.scheduler = new TickScheduler(
      c.tickRate,
      this.spaces,
      this.log.child('tick'),
      this.metrics,
      c.overload,
    );
    this.auth = new CoreAuth(this.ownership);
    this.permissions = new CorePermissions(c.roles);
    this.transport = new CoreTransport(
      {
        tickRate: c.tickRate,
        worldId: c.worldId,
        channelId: c.channelId,
        minClientBuild: c.minClientBuild,
        handshakeTimeoutMs: c.handshakeTimeoutMs,
        connectionTimeoutMs: c.connectionTimeoutMs,
        maxViolations: c.maxViolations,
        flagViolations: c.flagViolations,
        violationDecayPerSecond: c.violationDecayPerSecond,
        defaultRateLimit: c.defaultRateLimit,
        connectionRateLimit: c.connectionRateLimit,
        connectRateLimit: c.connectRateLimit,
        maxConnectionsPerAddress: c.maxConnectionsPerAddress,
        trustProxy: c.trustProxy,
        maxPayloadBytes: c.maxPayloadBytes,
        contentVersion: () => this.content.activeVersion,
      },
      this.events,
      this.log.child('net'),
      this.metrics,
      this.ownership,
      this.auth,
    );
    // Under sustained overload, logins pause until the load recovers (design 2.26.3).
    this.scheduler.onOverload = (overloaded) => {
      this.transport.busy = overloaded;
    };
    this.transport.maintenanceRoles = c.maintenance.enabled ? c.maintenance.roles : null;
    this.interest = new CoreInterest(
      c.interest.cellSize,
      c.interest.radiusCells,
      this.spaces,
      () => this.scheduler.currentTick,
      (id) => this.transport.viewOf(id),
      this.ownership,
    );
    this.http = new CoreHttp(
      this.ownership,
      this.log.child('http'),
      this.auth,
      this.permissions,
      c.trustProxy,
      c.routeRateLimits,
    );
    this.audit = new CoreAudit(this.db, c.gameId);
    this.commands = new CoreCommands(this.ownership, this.permissions, (caller, name, params) =>
      this.audit.write({
        actor: caller.id ?? caller.kind,
        action: 'command',
        target: name,
        data: { params: params as Record<string, unknown> },
      }),
    );
    this.expressions = new CoreExpressionEngine(this.ownership, (msg, data) =>
      this.log.warn(msg, data),
    );
    this.conditions = new CoreConditions(this.ownership);
    this.effects = new CoreEffects(this.ownership, this.log.child('effects'));
    this.triggers = new CoreTriggers(this.ownership, this.log.child('triggers'));
    this.resetClock = new CoreResetClock(
      c.resetClock,
      this.db.drizzle,
      c.gameId,
      this.events,
      this.log.child('reset'),
    );
    this.sessions = new CoreSessionRegistry(
      this.db,
      c.worldId,
      c.channelId,
      this.log.child('sessions'),
      c.sessionHeartbeatMs,
      c.sessionStaleMs,
    );
    this.strings = new CoreStrings(this.db.drizzle, c.gameId, c.defaultLocale, this.ownership);
    this.jobs = new CoreJobs(this.ownership, this.log.child('jobs'));
    this.settings = new CoreSettings(this.db, c.gameId, this.events, this.jobs, this.ownership);
    this.secrets = new CoreSecrets(
      this.db,
      c.gameId,
      this.log.child('secrets'),
      c.secretsKey,
      c.secretsKeyPrevious,
    );
    const serverInfo: SettingsInfo<unknown> = {
      restart: SERVER_RESTART,
      check: (v) => serverSettingsProblems(v as ServerSettings),
      // Pointed at another mail server, the password must be entered again, so whoever
      // changes the server cannot have it sent to one of theirs.
      boundSecrets: { 'mail.password': ['mail.host', 'mail.port', 'mail.security', 'mail.user'] },
    };
    // The kernel's own row holds the saved server settings; registered so that writes to it
    // leave the mail password out too.
    this.settings.register('core', serverSettingsSchema, serverInfo);
    this.configAdmin = new CoreConfigAdmin(
      this.settings,
      this.secrets,
      this.audit,
      this.expressions,
      {
        schema: serverSettingsSchema,
        info: serverInfo,
        secrets: this.settings.registration('core')!.secrets,
        defaults: fromEnv,
        // The restart fields as the server started, the live ones as they are now.
        running: () =>
          serverSettingsSchema.parse({
            ...this.config,
            ...liveOf(this.live),
            maintenance: this.live.maintenance,
            mail: this.live.mail,
          }),
        apply: (value) => this.applyLive(serverSettingsSchema.parse(value)),
      },
    );
    this.mailer = new CoreMailer(
      this.log.child('mail'),
      () => this.live.mail,
      () => this.secrets.get('core', 'mail.password'),
    );
    this.assets = new CoreAssets(this.db, c.gameId);
    this.transfer = new CoreTransfer({
      content: this.content,
      assets: this.assets,
      strings: this.strings,
      settings: this.settings,
      configAdmin: this.configAdmin,
      audit: this.audit,
      db: this.db,
      log: this.log.child('transfer'),
    });
    this.registerCore();
  }

  /** Puts the live server settings into effect (B4.2c); the others wait for a restart. */
  private applyLive(next: ServerSettings): void {
    const was = this.live.maintenance;
    const build = this.live.minClientBuild;
    this.live = next;
    this.transport.updateOptions(liveOf(next));
    // Clients older than the new minimum are asked to refresh (B3.10b).
    if (next.minClientBuild !== build) this.transport.broadcastUpdated();
    const m = next.maintenance;
    this.transport.maintenanceRoles = m.enabled ? m.roles : null;
    if (m.enabled !== was.enabled) {
      this.log.info(m.enabled ? 'maintenance mode on' : 'maintenance mode off');
    }
  }

  // ---------------------------------------------------------------- kernel wiring

  private registerCore(): void {
    this.strings.register('core', CORE_STRINGS);
    // A publish or a rollback tells every client (design 2.26.4, B3.10b).
    this.events.on('core', coreEvents.contentActivated.name, () =>
      this.transport.broadcastUpdated(),
    );
    // The website's creator applications go with the account (B3.2b; site.ts "/apply").
    this.events.on('core', 'account.purged', async (payload) => {
      const { accountId } = payload as { accountId: number };
      await this.db.query('DELETE FROM site_creator_applications WHERE account_id = $1', [
        accountId,
      ]);
    });
    this.scheduler.addSystem({
      name: 'core.dispatch-input',
      phase: 'input',
      order: -1e9,
      run: () => this.transport.dispatchInbox(),
    });
    this.scheduler.addSystem({
      name: 'core.flush-output',
      phase: 'replicate',
      order: 1e9,
      run: () => this.transport.flushAll(),
    });
    this.commands.register('core', {
      name: 'modules',
      description: 'Lists loaded modules',
      permission: 'gm.modules',
      params: z.object({}),
      run: () =>
        [...this.loaded.values()]
          .map((m) => `${m.manifest.id}@${m.manifest.version} (${m.manifest.layer})`)
          .join('\n'),
    });
    this.commands.register('core', {
      name: 'server.maintenance',
      description: 'Turns maintenance mode on or off: only the configured roles can log in',
      permission: 'server.maintenance',
      params: z.object({ on: z.boolean() }),
      // Saved like the settings screen's switch, so both always say the same, and another
      // process (the console) reaches the running server within a minute.
      run: async ({ on }, caller) => {
        const by = caller.id ?? caller.kind;
        for (let attempt = 0; ; attempt++) {
          const group = (await this.configAdmin.group(SERVER_GROUP))!;
          const result = await this.configAdmin.save(
            SERVER_GROUP,
            { maintenance: { enabled: on } },
            { by, revision: group.revision },
          );
          if (result.ok) break;
          if (result.error !== 'conflict' || attempt > 2) {
            throw new Error(`maintenance mode not changed: ${result.error}`);
          }
        }
        return on ? 'maintenance mode on' : 'maintenance mode off';
      },
    });
    this.commands.register('core', {
      name: 'reload',
      description: 'Hot-reloads a module from disk',
      permission: 'gm.reload',
      params: z.object({ module: z.string() }),
      run: async ({ module }) => {
        await this.reloadModule(module);
        return `reloaded ${module}`;
      },
    });
    this.commands.register('core', {
      name: 'trigger.fire',
      description: 'Fires a schedule trigger by name',
      permission: 'gm.trigger',
      params: z.object({
        name: z.string(),
        payload: z.record(z.string(), z.unknown()).prefault({}),
      }),
      run: async ({ name, payload }) => `${await this.triggers.fire(name, payload)} handler(s) ran`,
    });
    this.commands.register('core', {
      name: 'settings.reset',
      description:
        "Puts a module's settings (or `server`) back to their defaults, for when a bad value locks staff out. Secrets stay",
      contexts: ['console'],
      permission: 'settings.edit',
      params: z.object({ module: z.string() }),
      run: async ({ module }, caller) => {
        const done = await this.configAdmin.reset(module, caller.id ?? caller.kind);
        return done ? `settings of ${module} reset` : `nothing saved for ${module}`;
      },
    });
    this.commands.register('core', {
      name: 'content.rollback',
      description: 'Activates an earlier content version',
      permission: 'content.rollback',
      params: z.object({ version: z.number().int().positive() }),
      run: async ({ version }, caller) => {
        await this.content.rollback(version, { author: caller.id ?? caller.kind });
        return `content version ${version} is active`;
      },
    });
  }

  private contextFor(manifest: ModuleManifest): ModuleContext {
    const id = manifest.id;
    const declared = new Set([
      ...Object.keys(manifest.requires),
      ...Object.keys(manifest.optional),
    ]);
    const assertDeclared = (dep: string) => {
      if (!declared.has(dep)) {
        throw new Error(`${id} uses module ${dep} without declaring it in its manifest`);
      }
    };
    const log = this.log.child(id);
    const scheduler = this.scheduler;
    return {
      id,
      manifest,
      gameId: this.config.gameId,
      serverRole: this.config.serverRole,
      website: this.config.website,
      serverMode: this.config.mode,
      painter: this.config.painter && painterDirOf(this.config.painterDir) !== undefined,
      log,
      events: this.events.forOwner(id),
      ecs: {
        defineComponent: <T>(name: string) => this.components.define<T>(`${id}.${name}`),
      },
      spaces: this.spaces,
      scheduler: {
        addSystem: (def) => {
          if (!def.name.startsWith(`${id}.`))
            throw new Error(`system "${def.name}" must be in the "${id}." namespace`);
          return this.ownership.add(id, this.scheduler.addSystem(def));
        },
        tickRate: this.scheduler.tickRate,
        get currentTick() {
          return scheduler.currentTick;
        },
      },
      protocol: this.transport.forOwner(id),
      connections: this.transport.connectionsApi(),
      interest: this.interest.forOwner(id),
      auth: { setHook: (hook) => this.auth.set(id, hook) },
      content: this.content.forOwner(id),
      db: this.db.forOwner(id),
      commands: this.commands.forOwner(id),
      http: this.http.forOwner(id),
      expressions: this.expressions.forOwner(id),
      conditions: this.conditions.forOwner(id),
      effects: this.effects.forOwner(id),
      triggers: this.triggers.forOwner(id),
      resetClock: this.resetClock,
      sessions: this.sessions,
      strings: this.strings.forOwner(id),
      settings: this.settings.forOwner(id),
      secrets: this.secrets.forOwner(id),
      config: manifest.configAdmin ? this.configAdmin.forModule(id) : refusedConfig(id),
      transfer: manifest.configAdmin ? this.transfer : refusedTransfer(id),
      jobs: this.jobs.forOwner(id),
      mailer: this.mailer,
      assets: this.assets,
      metrics: this.metrics.scoped(id.replace(/-/g, '_')),
      permissions: this.permissions,
      audit: this.audit.forOwner(id),
      modules: {
        has: (dep) => {
          assertDeclared(dep);
          return this.loaded.has(dep);
        },
        api: <T extends object>(dep: string) => {
          assertDeclared(dep);
          if (!this.loaded.has(dep)) return undefined;
          // A proxy, so callers keep working across hot reloads of the dependency.
          return new Proxy({} as T, {
            get: (_t, prop) => {
              const target = this.loaded.get(dep)?.api as
                Record<string | symbol, unknown> | undefined;
              if (!target) throw new Error(`module ${dep} is not loaded`);
              const v = target[prop];
              return typeof v === 'function' ? (v as (...a: unknown[]) => unknown).bind(target) : v;
            },
          });
        },
      },
    };
  }

  // ---------------------------------------------------------------- lifecycle

  get moduleIds(): string[] {
    return [...this.loaded.keys()];
  }

  isRunning(): boolean {
    return this.running;
  }

  url(path = ''): string {
    if (!this.address) throw new Error('server is not listening');
    return `http://${this.address.host}:${this.address.port}${path}`;
  }

  wsUrl(): string {
    return this.url('/ws').replace(/^http/, 'ws');
  }

  /**
   * Boots: plans modules, runs register hooks, applies migrations, loads strings and
   * content, starts services and modules, then listens. Throws ModuleLoadError naming
   * the module when the enabled set cannot load.
   */
  async start(): Promise<void> {
    if (this.running || this.stopped) throw new Error('a server can only be started once');
    try {
      // The built web apps, checked first: a missing build stops the start (B9.0b).
      // With the website at the front (W0w) the game is at /play; its files stay where its
      // pages ask for them (`/bundle/...`, `/assets/lpc/...`), served as files only so that `/`
      // is the website's. A hub (W0s2) serves only the website's files: the game's, the editor's
      // and Painter's come from the game, through the pass-through.
      const mode = this.config.mode;
      const hub = mode === 'hub';
      const website = this.config.website;
      // The game's own website (owner, 14 November: "an all new website", net/site.ts): in the one
      // process, or in the front process that stays up while the game is stopped (mode hub).
      const ownSite = website && mode !== 'game';
      const web: WebApp[] = hub
        ? []
        : checkWebApps([
            ...(this.config.clientDir
              ? website
                ? [{ prefix: PLAY_PREFIX, dir: this.config.clientDir }]
                : [{ prefix: '/', dir: this.config.clientDir }]
              : []),
            ...(this.config.editorDir ? [{ prefix: '/editor/', dir: this.config.editorDir }] : []),
          ]);
      const siteDir = ownSite ? siteDirOf(this.config.siteDir) : '';
      if (ownSite) {
        if (!existsSync(resolve(siteDir, 'index.html'))) {
          throw new Error(`${siteDir} has no index.html: the website needs packages/site`);
        }
        web.push(siteApp(siteDir));
      }
      // Listed in the editor's Settings tab as Website: the texts, links and news of the site.
      // Also when the website runs apart from the game (the server app's front process serves
      // it and reads the same settings): the editor and the Admin page save them here.
      if ((ownSite || website) && !this.settings.registration(SITE_SETTINGS)) {
        this.settings.register(SITE_SETTINGS, siteSettingsSchema);
      }
      if (website && this.config.clientDir && !hub) {
        // The game's own files stay where its pages ask for them (`/bundle/...`, `/assets/...`),
        // served as files only, so that `/` is the website's.
        web.push({ prefix: '/', dir: resolve(this.config.clientDir), pages: false });
      }
      // Painter at /painter/ (W0x), with or without the website: only its own files.
      const painterDir = this.config.painter ? painterDirOf(this.config.painterDir) : undefined;
      if (painterDir && !hub) web.push(painterApp(painterDir));
      // The hub's pass-through starts first, so it knows every route that is the hub's own.
      const control =
        panelAddress(this.config.panelUrl) && this.config.panelToken
          ? panelControl(this.config.panelUrl!, this.config.panelToken)
          : null;
      if (hub) {
        const link: GameLink = gameLinkFrom({ gameUrl: this.config.gameUrl, control });
        this.hubFacts = gameFactsFrom(link, this.config.hubToken);
        this.hubLink = link;
        // The accounts module runs here and the game's connections and modules there: what it does
        // that the game must act on goes over the link (a password reset closes the thief's play).
        for (const name of HUB_EVENTS) {
          this.events.on('core', name, (payload) => {
            void sendEventToGame(link, this.config.hubToken, name, payload).catch(() => undefined);
          });
        }
        registerHub(this.http.app, {
          link,
          trustProxy: this.config.trustProxy,
          website,
          ownsApi: (method, path) => this.http.has(method, path),
          db: async () => {
            await this.db.drizzle.execute(sql`select 1`);
            return true;
          },
        });
      }
      const plan = await this.prepare();
      if (this.config.seedEmpty && !hub) await this.seedIfEmpty();
      if (this.savedProblem) {
        this.log.warn('the saved server settings do not fit and were not used', {
          fields: this.savedProblem,
        });
      }
      await this.secrets.rekey();
      await this.mailer.refresh();
      this.mailer.watchVault();
      if (!this.secrets.available && process.env.NODE_ENV === 'production') {
        this.log.warn('SECRETS_KEY is not set: secrets cannot be stored in the settings screen');
      }
      await this.configAdmin.applyServer();
      // Saved here, from the console or by another process: in effect within a minute.
      this.unwatchServer = this.settings.watch('core', () => this.configAdmin.applyServer());
      await this.strings.load();
      await this.content.loadActive();
      await this.recordModuleVersions();
      this.started.add('sessions');
      await this.sessions.start();
      this.started.add('reset-clock');
      await this.resetClock.start();
      this.started.add('write-behind');
      this.db.writeBehind.start();
      for (const p of plan) await this.startModule(p.manifest.id);
      if (!hub) this.registerHealthRoutes();
      if (mode === 'game')
        registerHubLink(
          this.http.app,
          this.config.hubToken,
          () => this.hubAnswer(),
          (name, payload) => this.fromHub(name, payload),
        );
      if (painterDir && !hub) {
        await registerPainter(
          this.http.app,
          painterDir,
          async () => (await this.signUpForm()).name,
        );
      }
      if (ownSite) {
        await registerSite(this.siteHost(siteDir, Boolean(painterDir)));
        // The owner runs the live server from the website (owner, 15 November).
        registerSiteServer(this.siteServerHost(control));
      }
      // Last, so every route above keeps its paths.
      if (web.length > 0) serveWebApps(this.http.app, web);
      this.started.add('http');
      await this.http.app.listen({ host: this.config.host, port: this.config.port });
      const addr = this.http.app.server.address();
      const port = typeof addr === 'object' && addr ? addr.port : this.config.port;
      this.address = {
        host: this.config.host === '0.0.0.0' ? '127.0.0.1' : this.config.host,
        port,
      };
      if (!hub) {
        this.started.add('transport');
        this.transport.attach(this.http.app.server);
        if (this.config.autoTick) this.scheduler.start();
      }
      this.running = true;
      this.log.info('server started', {
        port,
        modules: this.moduleIds,
        contentVersion: this.content.activeVersion,
      });
    } catch (err) {
      // Undo exactly what started, so a failed boot leaves no timers, sockets or modules behind.
      await this.teardown('boot_failed').catch((e: unknown) =>
        this.log.error('cleanup after failed boot failed', { err: String(e) }),
      );
      throw err;
    }
  }

  /** An event of the hub's accounts module, in the game: a sign-in is heard (security), a disconnect is done. */
  private fromHub(name: string, payload: unknown): void {
    const p = (payload ?? {}) as {
      accountId?: unknown;
      reason?: unknown;
      messageKey?: unknown;
      deviceIds?: unknown;
    };
    if (typeof p.accountId !== 'number') return;
    if (name === 'account.disconnect') {
      if (typeof p.reason !== 'string' || typeof p.messageKey !== 'string') return;
      const devices = Array.isArray(p.deviceIds) ? new Set(p.deviceIds.map(String)) : null;
      for (const conn of this.transport.connectionsApi().list()) {
        const d = conn.session.deviceId;
        if (conn.session.accountId !== p.accountId) continue;
        if (devices && !(d && devices.has(d))) continue;
        conn.close(p.reason, p.messageKey);
      }
    } else {
      this.events.emit(name, payload);
    }
  }

  /** What a game behind a hub tells it (W0s2): who is online and the facts the website shows. */
  private async hubAnswer(): Promise<GameFacts> {
    const r = await this.executeCommand('players.online', {});
    let players: GameFacts['players'] = [];
    if (r.ok) {
      try {
        players = JSON.parse(String(r.output)) as GameFacts['players'];
      } catch {
        players = [];
      }
    }
    return {
      playersOnline: this.transport.playersInWorld,
      version:
        process.env.ENGINE_VERSION?.replace(/^server-/, '') || String(this.content.activeVersion),
      playable: !this.live.maintenance.enabled,
      startedAt: this.startedAt,
      players,
    };
  }

  /** What the game's own website needs from this server (net/site.ts). */
  private siteHost(dir: string, painter: boolean): SiteHost {
    return {
      app: this.http.app,
      http: this.http.forOwner('site'),
      dir,
      can: (roles, permission) => this.permissions.can(roles, permission),
      editor: Boolean(this.config.editorDir),
      painter,
      query: (sql, params) => this.db.query(sql, params),
      names: (typeId) => {
        const out = new Map<string, string>();
        const type = this.content.typeOf(typeId);
        if (!type) return out;
        for (const [id, row] of this.content.snapshot().all(type.def)) {
          const name = (row as { name?: unknown }).name;
          out.set(String(id), typeof name === 'string' && name ? this.strings.t(name) : String(id));
        }
        return out;
      },
      content: () => {
        const snap = this.content.snapshot();
        const types: Record<string, unknown[]> = {};
        const text: Record<string, string> = {};
        const words = (v: unknown): void => {
          if (typeof v === 'string') {
            if (v.includes('.') && !(v in text)) {
              const said = this.strings.t(v);
              if (said !== v) text[v] = said;
            }
          } else if (Array.isArray(v)) v.forEach(words);
          else if (v && typeof v === 'object') Object.values(v).forEach(words);
        };
        for (const info of this.content.listTypes()) {
          if (EXPORT_HIDDEN.some((p) => info.id.startsWith(p))) continue;
          const type = this.content.typeOf(info.id);
          if (!type) continue;
          const rows = [...snap.all(type.def).values()];
          types[info.id] = rows;
          rows.forEach(words);
        }
        return { version: snap.versionId, types, text };
      },
      hasTable: async (name) =>
        (
          await this.db.query<{ n: number }>(
            'SELECT 1 AS n FROM information_schema.tables WHERE table_schema = current_schema() AND table_name = $1',
            [name],
          )
        ).length > 0,
      facts: async () => {
        const own = this.ownFacts();
        // The front process asks the game (it may be stopped: then it is offline).
        const away = this.config.mode === 'hub' ? await this.hubFacts?.get() : undefined;
        return {
          name: (await this.signUpForm()).name,
          version: away?.version || own.version,
          playersOnline: away ? away.playersOnline : own.playersOnline,
          maintenance: this.live.maintenance.enabled,
          online: this.config.mode !== 'hub' || Boolean(away),
        };
      },
      settings: async (): Promise<SiteSettings> => {
        try {
          return await this.settings.get(SITE_SETTINGS, siteSettingsSchema);
        } catch (err) {
          // A hand-made row that does not fit: the defaults, as the settings screen shows them.
          this.log.warn('the website settings do not fit and were not used', { err: String(err) });
          return siteSettingsSchema.parse({});
        }
      },
    };
  }

  /** Players online and the version, as this process knows them. */
  private ownFacts(): { playersOnline: number; version: string } {
    return {
      playersOnline: this.transport.playersInWorld,
      // The server app's release (ENGINE_VERSION, such as server-2026.11.11), else the game's
      // published content version.
      version:
        process.env.ENGINE_VERSION?.replace(/^server-/, '') || String(this.content.activeVersion),
    };
  }

  /** What the website's Server section needs from this server (net/site-server.ts). */
  private siteServerHost(control: ServerControl | null): SiteServerHost {
    const hub = this.config.mode === 'hub';
    return {
      app: this.http.app,
      http: this.http.forOwner('site'),
      control,
      apart: hub,
      facts: async () => {
        const own = this.ownFacts();
        if (!hub) return own;
        const g = await this.hubFacts?.get();
        return { playersOnline: g?.playersOnline ?? 0, version: g?.version || own.version };
      },
      players: async () => {
        if (hub) return (await this.hubFacts?.get())?.players ?? [];
        const r = await this.executeCommand('players.online', {});
        if (!r.ok) return [];
        try {
          return JSON.parse(String(r.output)) as Awaited<ReturnType<SiteServerHost['players']>>;
        } catch {
          return [];
        }
      },
      audit: (entry) => this.audit.write(entry),
    };
  }

  /** The game's name and address, as the accounts module's sign-up form says them. */
  private async signUpForm(): Promise<{ name: string; address: string }> {
    try {
      const res = await this.http.app.inject({ method: 'GET', url: '/api/accounts/sign-up' });
      const body = res.json() as { game?: unknown; gameUrl?: unknown };
      return {
        name: typeof body.game === 'string' && body.game.trim() ? body.game : 'KichiCreator game',
        address: typeof body.gameUrl === 'string' ? body.gameUrl : '',
      };
    } catch {
      // No accounts module: the generic name.
      return { name: 'KichiCreator game', address: '' };
    }
  }

  private prepared: PlannedModule[] | undefined;

  /** Plans modules, runs their register hooks and applies migrations. Used by start and db tools. */
  async prepare(): Promise<PlannedModule[]> {
    if (this.prepared) return this.prepared;
    const plan = planModules(this.initialModules);
    for (const p of plan) await this.registerModule(p);
    await this.db.migrate(['core', ...plan.map((p) => p.manifest.id)]);
    this.prepared = plan;
    return plan;
  }

  /** Runs each module's seed hook in dependency order (db:seed). */
  async seed(): Promise<string[]> {
    const plan = await this.prepare();
    const seeded: string[] = [];
    for (const p of plan) {
      const m = this.loaded.get(p.manifest.id)!;
      if (m.def.seed) {
        await m.def.seed(m.ctx);
        seeded.push(p.manifest.id);
      }
    }
    return seeded;
  }

  /**
   * A new game's first start (B9.0b): on a database with nothing published, the modules'
   * seeds write their drafts and they are published, so the first player has a world to
   * walk in. A demo world arrives the same way, as a module's seed. Content once published
   * is never touched again, so restarts and redeploys keep the game as it is. One process
   * at a time (an advisory lock, so two starting together seed once). A seed or a publish
   * that fails removes the drafts it wrote, so a fixed seed starts clean, and throws. A
   * seed killed part way (a redeploy's kill, no memory left) leaves a note of the drafts
   * there before it (`core_seeding`), so the next start removes the rest first and never
   * publishes half a world. Returns the published version, or undefined when there was
   * content already or no module has a seed.
   */
  async seedIfEmpty(): Promise<number | undefined> {
    await this.prepare();
    return this.db.withAdvisoryLock(SEED_LOCK, async () => {
      if ((await this.content.versions()).length > 0) return undefined;
      const gameId = this.config.gameId;
      const types = this.content.listTypes();
      const drafts = async (): Promise<Record<string, string[]>> => {
        const all: Record<string, string[]> = {};
        for (const t of types) {
          all[t.id] = (await this.content.draftRows(t.id)).map(({ row }) => String(row[t.key]));
        }
        return all;
      };
      // Removes the drafts that were not there before the seed.
      const takeBack = async (before: Record<string, string[]>) => {
        for (const t of types) {
          const kept = new Set(before[t.id] ?? []);
          for (const { row } of await this.content.draftRows(t.id)) {
            const key = row[t.key] as string | number;
            if (!kept.has(String(key))) await this.content.deleteDraft(t.def, key, 'seed');
          }
        }
      };
      const [left] = await this.db.query<{ drafts: Record<string, string[]> }>(
        'SELECT drafts FROM core_seeding WHERE game_id = $1',
        [gameId],
      );
      if (left) {
        await takeBack(left.drafts);
        this.log.warn('a seed that stopped part way was taken back', {});
      }
      const before = await drafts();
      await this.db.query(
        `INSERT INTO core_seeding (game_id, drafts) VALUES ($1, $2)
         ON CONFLICT (game_id) DO UPDATE SET drafts = $2, started_at = now()`,
        [gameId, JSON.stringify(before)],
      );
      const done = () => this.db.query('DELETE FROM core_seeding WHERE game_id = $1', [gameId]);
      try {
        const seeded = await this.seed();
        if (seeded.length === 0) {
          await done();
          return undefined;
        }
        const result = await this.content.publish({ author: 'seed', note: 'starter content' });
        const errors = result.issues.filter((i) => i.severity === 'error');
        if (!result.ok) {
          throw new Error(
            `the seeded content did not publish: ${errors
              .map((i) => `${i.contentType ?? ''} ${i.key ?? ''} ${i.message}`.trim())
              .join('; ')}`,
          );
        }
        await done();
        const warnings = result.issues.filter((i) => i.severity === 'warning');
        if (warnings.length > 0) {
          this.log.warn('the seeded content has warnings', {
            warnings: warnings.map((i) => `${i.contentType ?? ''} ${i.key ?? ''} ${i.message}`),
          });
        }
        this.log.info('new game seeded', { modules: seeded, contentVersion: result.versionId });
        return result.versionId;
      } catch (err) {
        await takeBack(before);
        await done();
        throw err;
      }
    });
  }

  private registerHealthRoutes(): void {
    // Assets by content hash (design 2.26.4): the URL names the bytes, so they never change.
    this.http.app.get<{ Params: { file: string } }>('/assets/:file', async (req, reply) => {
      const asset = await this.assets.get(req.params.file.replace(/\.[a-z0-9]+$/, ''));
      if (!asset) return reply.code(404).send({ error: 'not_found' });
      return reply
        .header('content-type', asset.mime)
        .header('cache-control', 'public, max-age=31536000, immutable')
        .header('etag', `"${asset.hash}"`)
        .header('x-content-type-options', 'nosniff')
        .send(Buffer.from(asset.data));
    });
    // Clients show server messages by key (design 2.26.6); they fetch the text once, in
    // the locale they ask for or the nearest one the game has (B2.19b). `default` is the
    // game's default language: a client asks for it until the player picks one (B2.19c).
    this.http.app.get<{ Params: { locale: string } }>(
      '/api/strings/:locale',
      async (req, reply) => {
        const locale =
          req.params.locale === 'default'
            ? this.strings.defaultLocale
            : this.strings.pick(req.params.locale);
        return reply.header('cache-control', 'no-cache').send({
          locale,
          // What the player's settings window offers.
          locales: this.strings.locales(),
          strings: this.strings.all(locale),
          // Which content they go with: a client that later connects on a newer version
          // knows to fetch them again (B3.10b).
          contentVersion: this.content.activeVersion,
        });
      },
    );
    this.http.app.get('/healthz', async (_req, reply) => {
      let db = 'ok';
      try {
        await this.db.drizzle.execute(sql`select 1`);
      } catch {
        db = 'down';
      }
      return reply.code(db === 'ok' ? 200 : 503).send({
        status: db === 'ok' ? 'ok' : 'degraded',
        db,
        // A test or a live server (B4.8b): the game and the editor say which.
        role: this.config.serverRole,
        modules: this.moduleIds,
        tick: this.scheduler.currentTick,
        connections: this.transport.connectionCount,
        contentVersion: this.content.activeVersion,
        processId: this.sessions.processId,
      });
    });
    // The server app's door (H1): closed unless ADMIN_TOKEN is set.
    if (this.config.adminToken) {
      registerLocalAdmin(
        this.http.app,
        this.config.adminToken,
        {
          announce: (text) => this.executeCommand('chat.announce', { text }),
          saveGame: (message) => this.executeCommand('game.save-github', { message }),
          gameZip: () => this.executeCommand('game.files-zip', {}),
          createAdmin: (email, password, gameName) =>
            this.executeCommand('accounts.create-admin', {
              email,
              password,
              ...(gameName && { gameName }),
            }),
        },
        localSecrets(this.configAdmin, this.secrets),
      );
    }
    this.http.app.get('/metrics', async (_req, reply) =>
      reply.type('text/plain').send(this.metrics.render()),
    );
  }

  private async registerModule(p: PlannedModule): Promise<LoadedModule> {
    const ctx = this.contextFor(p.manifest);
    try {
      await p.def.register?.(ctx);
    } catch (err) {
      this.ownership.release(p.manifest.id);
      throw new ModuleLoadError(
        `${p.manifest.id} failed to register: ${(err as Error).message}`,
        p.manifest.id,
      );
    }
    const loaded: LoadedModule = {
      def: p.def,
      manifest: p.manifest,
      ctx,
      api: p.def.api?.(ctx),
      started: false,
    };
    this.loaded.set(p.manifest.id, loaded);
    return loaded;
  }

  private async startModule(id: string): Promise<void> {
    const m = this.loaded.get(id)!;
    await m.def.start?.(m.ctx);
    m.started = true;
    this.log.info('module started', { module: id, version: m.manifest.version });
  }

  private async stopModule(id: string): Promise<void> {
    const m = this.loaded.get(id);
    if (!m) return;
    try {
      if (m.started) await m.def.stop?.(m.ctx);
    } catch (err) {
      this.log.error('module stop failed', { module: id, err: String(err) });
    }
    m.started = false;
    this.ownership.release(id);
  }

  private async recordModuleVersions(): Promise<void> {
    for (const m of this.loaded.values()) {
      await this.db.drizzle
        .insert(coreModuleVersions)
        .values({ moduleId: m.manifest.id, version: m.manifest.version })
        .onConflictDoUpdate({
          target: coreModuleVersions.moduleId,
          set: { version: m.manifest.version, updatedAt: new Date() },
        });
    }
  }

  /** Module loaders for reloadModule without an explicit definition (set by main). */
  moduleSources = new Map<string, () => Promise<ModuleDefinition>>();

  /**
   * Hot reload (design 2.26.5): serialize, stop, drop every registration, register and
   * start the new definition, then restore state if the state version is unchanged.
   */
  async reloadModule(id: string, next?: ModuleDefinition): Promise<void> {
    const old = this.loaded.get(id);
    if (!old) throw new Error(`module ${id} is not loaded`);
    if (old.manifest.requiresRestart)
      throw new Error(`module ${id} requires a server restart to reload`);
    const source = this.moduleSources.get(id);
    const def = next ?? (source ? await source() : undefined);
    if (!def) throw new Error(`no source to reload module ${id} from`);
    const manifest = parseManifest(def);
    if (manifest.id !== id)
      throw new Error(`reloaded module has id ${manifest.id}, expected ${id}`);
    // Re-plan the whole set with the new manifest so dependency and layer rules still hold.
    planModules([
      ...[...this.loaded.values()].filter((m) => m.manifest.id !== id).map((m) => m.def),
      def,
    ]);

    const state = old.def.serialize?.(old.ctx);
    await this.stopModule(id);
    this.loaded.delete(id);
    try {
      const loaded = await this.registerModule({ def, manifest });
      await this.db.migrate([id]);
      // Reload the active content so rows are parsed with the module's current schemas.
      await this.content.loadActive();
      if (state !== undefined && manifest.stateVersion === old.manifest.stateVersion) {
        def.restore?.(loaded.ctx, state);
      }
      await this.startModule(id);
    } catch (err) {
      // Put the previous version back so a failed reload never leaves the module half-loaded.
      this.ownership.release(id);
      this.loaded.delete(id);
      const back = await this.registerModule({ def: old.def, manifest: old.manifest });
      if (state !== undefined) old.def.restore?.(back.ctx, state);
      await this.content.loadActive();
      await this.startModule(id);
      throw new Error(
        `reload of ${id} failed, previous version restored: ${(err as Error).message}`,
      );
    }
    await this.recordModuleVersions();
    this.log.info('module reloaded', { module: id, version: manifest.version });
  }

  /** Runs one tick by hand (when autoTick is off). */
  runTick(): void {
    this.scheduler.runTick();
  }

  async executeCommand(
    name: string,
    params: unknown,
    caller: Caller = { kind: 'console', roles: [] },
  ) {
    return this.commands.execute(name, params, caller);
  }

  /**
   * Graceful shutdown (design 2.26.3): stop logins, stop ticking, stop modules in reverse
   * order, flush write-behind, disconnect clients with a reason, release sessions.
   * Safe to call more than once and after a failed start.
   */
  async stop(reason = 'shutdown'): Promise<void> {
    if (this.stopped) return;
    await this.teardown(reason);
    this.log.info('server stopped', { reason });
  }

  private async teardown(reason: string): Promise<void> {
    this.stopped = true;
    if (this.running) this.events.emit(coreEvents.serverStopping.name, { reason });
    this.running = false;
    this.transport.stopAcceptingLogins();
    this.scheduler.stop();
    this.unwatchServer?.();
    for (const id of [...this.loaded.keys()].reverse()) await this.stopModule(id);
    this.loaded.clear();
    await this.mailer.stop();
    if (this.started.has('write-behind')) await this.db.writeBehind.flushNow();
    if (this.started.has('transport')) await this.transport.close(reason);
    if (this.started.has('sessions')) await this.sessions.stop();
    if (this.started.has('reset-clock')) this.resetClock.stop();
    if (this.started.has('http')) await this.http.app.close();
    this.started.clear();
    await this.db.close();
  }
}
