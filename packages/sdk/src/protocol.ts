import type { Codec } from '@mmorpg/shared';
import type { EntityId } from './ecs.js';

export interface RateLimit {
  /** Sustained messages per second. */
  perSecond: number;
  /** Bucket size. Defaults to perSecond. */
  burst?: number;
}

/**
 * A binary message type in a module's own namespace (design 2.1). The name must start
 * with `<module>.`. Content validation is the owning module's job; the core only checks
 * framing and rate limits (design 2.9.3).
 */
export interface MessageDef<T> {
  readonly name: string;
  readonly codec: Codec<T>;
  /** Who sends it: the client, the server, or both. */
  readonly direction: 'client' | 'server' | 'both';
  readonly rateLimit?: RateLimit;
}

export function defineMessage<T>(
  name: string,
  codec: Codec<T>,
  options: { direction: MessageDef<T>['direction']; rateLimit?: RateLimit },
): MessageDef<T> {
  return { name, codec, direction: options.direction, rateLimit: options.rateLimit };
}

export interface Session {
  readonly id: string;
  readonly accountId: number | null;
  characterId: number | null;
  readonly roles: readonly string[];
  readonly worldId: number;
  readonly channelId: number;
  /**
   * The device the player connects from, as the auth hook knows it (accounts: a long-lived
   * browser cookie), or null when unknown. A hint for session rules, not proof.
   */
  readonly deviceId?: string | null;
}

export interface Connection {
  readonly id: string;
  readonly session: Session;
  readonly remoteAddress: string;
  send<T>(message: MessageDef<T>, payload: T): void;
  /** Closes with a reason code and a localized string key shown to the player. */
  close(reason: string, messageKey?: string): void;
  /**
   * Counts a violation found by the module that owns a message (a speed hack, an invalid
   * value). Repeat violations are logged and the connection closed (design 2.6).
   */
  reportViolation(what: string): void;
  /**
   * Records a suspicion for staff to review, such as a long streak of casts before their
   * cooldown ends. Never disconnects or punishes (design 2.6, B3.1b): the security module
   * stores it, and without that module it is only logged. `kind` starts with the reporting
   * module's id, for example `skills.early-casts`.
   */
  flag(kind: string, detail?: Record<string, unknown>): void;
  /** Interest management viewpoint for this connection (design 2.6). */
  view: { spaceId: string; entity: EntityId } | null;
  readonly data: Map<string, unknown>;
}

export interface Protocol {
  register<T>(message: MessageDef<T>): void;
  on<T>(message: MessageDef<T>, handler: (conn: Connection, payload: T) => void): () => void;
  broadcast<T>(message: MessageDef<T>, payload: T, filter?: (conn: Connection) => boolean): void;
}

export interface Connections {
  get(id: string): Connection | undefined;
  list(): Connection[];
}

export interface AuthResult {
  ok: boolean;
  /**
   * Player-visible reason, as a string key in the auth module's namespace (for example
   * `accounts.auth.banned`). Defaults to `core.disconnect.auth_failed`.
   */
  messageKey?: string;
  accountId?: number;
  roles?: string[];
  /** The device the token was issued to, if the auth module knows it (Session.deviceId). */
  deviceId?: string;
}

/** Who an HTTP request belongs to, as resolved by the auth hook. */
export interface HttpSession {
  accountId: number;
  roles: string[];
  /** How other staff see this person, for example in edit locks and the audit view. */
  name?: string;
  /** Whether the session passed two-step sign-in (an authenticator code at login). */
  mfa?: boolean;
  /**
   * The two-step came from a trusted device, not from a code entered in this session
   * (accounts, B3.1e). The editor can ask for the code again before a publish.
   */
  trusted?: boolean;
}

/** Implemented by the accounts module (design 2.9.1). */
export interface AuthHook {
  /** WebSocket handshake: the token from core.hello. */
  authenticate(token: string, info: { remoteAddress: string }): Promise<AuthResult>;
  /**
   * HTTP requests (editor API, account pages): reads the session from the request,
   * for example a cookie. Returns null for an anonymous request (review D17).
   */
  authenticateHttp?(request: {
    headers: Record<string, string | string[] | undefined>;
    ip: string;
    /** The route asked for, without the query, for example `/api/accounts/me`. */
    path: string;
  }): Promise<HttpSession | null>;
}

export interface Auth {
  setHook(hook: AuthHook): void;
}
