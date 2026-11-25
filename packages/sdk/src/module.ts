import type { ContentRegistry } from './content.js';
import type { Ecs, Scheduler, SpaceManager } from './ecs.js';
import type { EventBus } from './events.js';
import type { ExpressionEngine } from './expressions.js';
import type { Interest } from './interest.js';
import type { ModuleManifest, ModuleManifestInput } from './manifest.js';
import type { Auth, Connections, Protocol } from './protocol.js';
import type {
  CommandRegistry,
  ConditionRegistry,
  EffectRegistry,
  ScheduleTriggers,
} from './registries.js';
import type {
  AssetStore,
  AuditLog,
  ConfigAdmin,
  Http,
  Jobs,
  Logger,
  Mailer,
  Metrics,
  Permissions,
  Persistence,
  ResetClock,
  Secrets,
  SessionRegistry,
  ServerRole,
  Settings,
  StringTable,
  GameTransfer,
} from './services.js';

export interface ModuleLookup {
  /** True when the module is loaded. Only declared dependencies may be asked about. */
  has(id: string): boolean;
  /**
   * The public API of a declared dependency, or undefined when an optional one is not
   * loaded. The returned object follows hot reloads of that module.
   */
  api<T extends object>(id: string): T | undefined;
}

/**
 * Everything a module can reach. Each module gets its own context; registrations made
 * through it are removed when the module stops or reloads.
 */
export interface ModuleContext {
  readonly id: string;
  readonly manifest: ModuleManifest;
  readonly gameId: number;
  /** Whether this server is a test or a live server (B4.8b). Gameplay does not branch on it. */
  readonly serverRole: ServerRole;
  /**
   * Whether the website is at the front of this address (W0w): the game is then at `/play`
   * and its links, such as the ones in emails and the app's start page, say so.
   */
  readonly website: boolean;
  /**
   * How this process runs (W0s2): `single` (everything, the default), `hub` (the accounts and the
   * website only, in front of a game that runs apart) or `game` (every module, behind a hub). A hub
   * holds no game connections and does not run jobs that need the game's other modules.
   */
  readonly serverMode?: 'single' | 'hub' | 'game';
  /** Whether Painter, the art tool, is served at /painter/ on this server (W0x). */
  readonly painter: boolean;
  readonly log: Logger;
  readonly events: EventBus;
  readonly ecs: Ecs;
  readonly spaces: SpaceManager;
  readonly scheduler: Scheduler;
  readonly protocol: Protocol;
  readonly connections: Connections;
  readonly interest: Interest;
  readonly auth: Auth;
  readonly content: ContentRegistry;
  readonly db: Persistence;
  readonly commands: CommandRegistry;
  readonly http: Http;
  readonly expressions: ExpressionEngine;
  readonly conditions: ConditionRegistry;
  readonly effects: EffectRegistry;
  readonly triggers: ScheduleTriggers;
  readonly resetClock: ResetClock;
  readonly sessions: SessionRegistry;
  readonly strings: StringTable;
  readonly settings: Settings;
  /** The module's own secret settings fields, decrypted on the server (B4.2c). */
  readonly secrets: Secrets;
  /**
   * All configuration, for the editor's settings screen (B4.2c). Only a module whose
   * manifest says `configAdmin` (meta layer) may use it; for any other every call throws.
   */
  readonly config: ConfigAdmin;
  /** The whole game as a file's data (B4.8b); for `configAdmin` modules only, as `config`. */
  readonly transfer: GameTransfer;
  readonly jobs: Jobs;
  readonly mailer: Mailer;
  readonly assets: AssetStore;
  readonly metrics: Metrics;
  readonly permissions: Permissions;
  readonly audit: AuditLog;
  readonly modules: ModuleLookup;
}

export interface ModuleDefinition<Api extends object = object, State = unknown> {
  readonly manifest: ModuleManifestInput;
  /**
   * Registers messages, content types, components, conditions, effects, commands, routes
   * and migrations. Runs in dependency order before any module starts.
   */
  register?(ctx: ModuleContext): void | Promise<void>;
  /** The public API other modules reach through ctx.modules.api(id). */
  api?(ctx: ModuleContext): Api;
  /** Writes starter rows for a new database (db:seed). Must be safe to run twice. */
  seed?(ctx: ModuleContext): void | Promise<void>;
  start?(ctx: ModuleContext): void | Promise<void>;
  stop?(ctx: ModuleContext): void | Promise<void>;
  /** Hot reload hooks (design 2.26.5). */
  serialize?(ctx: ModuleContext): State;
  restore?(ctx: ModuleContext, state: State): void;
}

export function defineModule<Api extends object = object, State = unknown>(
  def: ModuleDefinition<Api, State>,
): ModuleDefinition<Api, State> {
  return def;
}
