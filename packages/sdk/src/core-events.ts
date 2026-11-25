import { defineEvent } from './events.js';
import type { ResetEvent } from './services.js';

/** A connection was flagged for staff to review (Connection.flag, or the gateway itself). */
export interface ConnectionFlag {
  connectionId: string;
  accountId: number | null;
  characterId: number | null;
  remoteAddress: string;
  deviceId: string | null;
  /** What was seen, starting with the reporter's id: `core.flood`, `skills.early-casts`. */
  kind: string;
  detail: Record<string, unknown>;
}

/** Events the kernel emits. */
export const coreEvents = {
  connectionOpened: defineEvent<{ connectionId: string }>('core.connection.opened'),
  /**
   * `reason` is the disconnect reason code, or `closed` when the client went away.
   * `silentMs` is how long the client had sent nothing when it closed: long after a lost
   * signal (`timed_out`), so time it stood still can count toward the combat logout time.
   */
  connectionClosed: defineEvent<{ connectionId: string; reason: string; silentMs?: number }>(
    'core.connection.closed',
  ),
  connectionFlagged: defineEvent<ConnectionFlag>('core.connection.flagged'),
  /** A new content version is active. New spaces use it; existing ones keep theirs. */
  contentActivated: defineEvent<{ versionId: number; previousVersionId: number }>(
    'core.content.activated',
  ),
  /**
   * A module's settings or secrets were saved (B4.2c): the dotted paths that changed, never
   * their values; none when the whole object was replaced. `moduleId` is `core` for the
   * server's own config. Global, so other processes reload too once channels exist.
   */
  settingsChanged: defineEvent<{ moduleId: string; paths: string[] }>('core.settings.changed', {
    global: true,
  }),
  resetDaily: defineEvent<ResetEvent>('reset.daily'),
  resetWeekly: defineEvent<ResetEvent>('reset.weekly'),
  serverStopping: defineEvent<{ reason: string }>('core.server.stopping'),
  /** A simulation space was created or destroyed (instance-scoped state is cleared on destroy). */
  spaceCreated: defineEvent<{ spaceId: string; kind: string }>('core.space.created'),
  spaceDestroyed: defineEvent<{ spaceId: string; kind: string }>('core.space.destroyed'),
};
