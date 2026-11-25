/** A typed event on the module-to-module bus (design 2.1). */
export interface EventDef<T> {
  readonly name: string;
  /**
   * Global events cross processes once channels exist (party, guild, presence, whisper,
   * auction, mail, faction.changed). In v1 both scopes are in-process (design 2.26.1).
   */
  readonly global: boolean;
  /** Phantom field that carries the payload type. */
  readonly __payload?: T;
}

export function defineEvent<T>(name: string, options: { global?: boolean } = {}): EventDef<T> {
  return { name, global: options.global ?? false };
}

export interface EventBus {
  on<T>(event: EventDef<T>, handler: (payload: T) => void | Promise<void>): () => void;
  emit<T>(event: EventDef<T>, payload: T): void;
  /**
   * Runs every handler in subscription order and waits for each. Rejects after all ran
   * when one threw or rejected, so the caller keeps its record and tries again later: for
   * work that must finish, such as purging a deleted account (design 2.26.7). Handlers of
   * such events return their promise and are safe to run twice.
   */
  emitAndWait<T>(event: EventDef<T>, payload: T): Promise<void>;
}
