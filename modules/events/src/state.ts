import type { ModuleContext } from '@mmorpg/sdk';

/**
 * Whose world a value is read in: the live world (null), or a private copy of it (a test play
 * of drafts, B4.8b), whose whole-server values stay in memory and never reach the live game.
 */
export type Realm = string | null;

/** A switch (`s:<id>`), a variable (`v:<id>`) or an event's self switch (`e:<event>:<letter>`). */
export type StateKey = string;

export const switchKey = (id: number): StateKey => `s:${id}`;
export const variableKey = (id: number): StateKey => `v:${id}`;
export const selfKey = (event: number, letter: string): StateKey => `e:${event}:${letter}`;

/** Who a value belongs to: a character, or everyone (null). */
export interface Owner {
  characterId: number | null;
  realm: Realm;
}

/**
 * Switches, variables and self switches (design 2.11.2) in their scopes: the whole server's
 * (loaded at start), each character's (loaded as it enters the world, dropped as it leaves)
 * and a test play's own copy of the whole server's. A write changes memory at once, so pages
 * switch on the next look, and is saved in order with that owner's other writes and loads.
 * Writes to one value that wait for their save are saved once, with the last value (a
 * script that sets a variable in a loop writes one row, not thousands).
 */
export class EventState {
  private global = new Map<StateKey, number>();
  /** Test plays' whole-server values, by copy; never saved. */
  private copies = new Map<string, Map<StateKey, number>>();
  /** Characters in the world, with what they set. */
  private players = new Map<number, Map<StateKey, number>>();
  /** Saves and loads waiting, per character (0: the whole server's), so they land in order. */
  private chains = new Map<number, Promise<unknown>>();
  /** Saves queued and not started, by owner and key: a later write only changes the value. */
  private unsaved = new Map<string, { value: number; done: Promise<void> }>();
  /** What was written for a character while its load was on its way, put over what it read. */
  private early = new Map<number, Map<StateKey, number>>();
  /** The newest load of each character: an older one, or one from before it left, does nothing. */
  private loading = new Map<number, object>();
  /** Told when a value changes: for a character, or everyone (null). */
  onChange: (characterId: number | null, realm: Realm) => void = () => {};

  constructor(private readonly ctx: ModuleContext) {}

  /** Takes over the values of the version before (hot reload). */
  takeOver(old: EventState): void {
    this.global = old.global;
    this.copies = old.copies;
    this.players = old.players;
    this.chains = old.chains;
    this.unsaved = old.unsaved;
    this.early = old.early;
    this.loading = old.loading;
  }

  private queue<T>(owner: number, fn: () => Promise<T>): Promise<T> {
    const before = this.chains.get(owner) ?? Promise.resolve();
    const next = before.then(fn, fn);
    const settled = next.catch(() => {});
    this.chains.set(owner, settled);
    void settled.then(() => {
      if (this.chains.get(owner) === settled) this.chains.delete(owner);
    });
    return next;
  }

  /** Reads the whole server's values (start). */
  async loadGlobal(): Promise<void> {
    const rows = await this.ctx.db.query<{ kind: string; id: number; value: number }>(
      'SELECT kind, id, value FROM events_state_global',
    );
    const self = await this.ctx.db.query<{ event_id: number; letter: string }>(
      'SELECT event_id, letter FROM events_state_self WHERE character_id = 0',
    );
    const values = new Map<StateKey, number>();
    for (const r of rows) values.set(`${r.kind}:${r.id}`, r.value);
    for (const r of self) values.set(selfKey(r.event_id, r.letter), 1);
    this.global = values;
  }

  /**
   * Reads a character's values as it enters the world; after its earlier saves land. Values
   * in memory are never replaced (a resumed connection: memory is as new as the table or
   * newer), and what was written while the read was on its way goes over what it read.
   */
  async load(characterId: number): Promise<void> {
    const ticket = {};
    this.loading.set(characterId, ticket);
    let early = this.early.get(characterId);
    if (!early && !this.players.has(characterId)) {
      this.early.set(characterId, (early = new Map()));
    }
    await this.queue(characterId, async () => {
      const rows = await this.ctx.db.query<{ kind: string; id: number; value: number }>(
        'SELECT kind, id, value FROM events_state_player WHERE character_id = $1',
        [characterId],
      );
      const self = await this.ctx.db.query<{ event_id: number; letter: string }>(
        'SELECT event_id, letter FROM events_state_self WHERE character_id = $1',
        [characterId],
      );
      if (this.loading.get(characterId) !== ticket) return;
      this.loading.delete(characterId);
      if (early && this.early.get(characterId) === early) this.early.delete(characterId);
      let values = this.players.get(characterId);
      if (!values) {
        values = new Map();
        for (const r of rows) values.set(`${r.kind}:${r.id}`, r.value);
        for (const r of self) values.set(selfKey(r.event_id, r.letter), 1);
        this.players.set(characterId, values);
      }
      for (const [key, value] of early ?? []) values.set(key, value);
    });
    this.onChange(characterId, null);
  }

  /** A character left the world: its values leave memory (its saves still land). */
  unload(characterId: number): void {
    this.players.delete(characterId);
    this.early.delete(characterId);
    this.loading.delete(characterId);
  }

  /** Whether a character's values are in memory: until then its events wait. */
  loaded(characterId: number): boolean {
    return this.players.has(characterId);
  }

  /** A value; undefined when never set (a variable's `initial` applies, a switch is off). */
  read(key: StateKey, owner: Owner): number | undefined {
    if (owner.characterId !== null) return this.players.get(owner.characterId)?.get(key);
    if (owner.realm !== null) {
      const copy = this.copies.get(owner.realm);
      if (copy?.has(key)) return copy.get(key);
    }
    return this.global.get(key);
  }

  /**
   * Sets a value: in memory now, saved in order after. A test play's whole-server values stay
   * in its copy. Resolves once saved; a failed save is logged and memory keeps the value.
   */
  async write(key: StateKey, value: number, owner: Owner): Promise<void> {
    const { characterId, realm } = owner;
    if (characterId === null && realm !== null) {
      let copy = this.copies.get(realm);
      if (!copy) this.copies.set(realm, (copy = new Map()));
      copy.set(key, value);
      this.onChange(null, realm);
      return;
    }
    if (characterId === null) this.global.set(key, value);
    else if (this.players.has(characterId)) this.players.get(characterId)!.set(key, value);
    // A character still loading gets the value over what its load reads.
    else this.early.get(characterId)?.set(key, value);
    this.onChange(characterId, realm);
    const slot = `${characterId ?? 0}|${key}`;
    const waiting = this.unsaved.get(slot);
    if (waiting) {
      waiting.value = value;
      return waiting.done;
    }
    const entry = { value, done: Promise.resolve() };
    this.unsaved.set(slot, entry);
    entry.done = this.queue(characterId ?? 0, async () => {
      // Writes from here on queue a save of their own.
      if (this.unsaved.get(slot) === entry) this.unsaved.delete(slot);
      await this.save(key, entry.value, characterId);
    }).catch((err: unknown) => {
      this.ctx.log.error('saving an event value failed', { key, characterId, err: String(err) });
      throw err;
    });
    return entry.done;
  }

  private async save(key: StateKey, value: number, characterId: number | null): Promise<void> {
    const [kind, a, b] = key.split(':');
    if (kind === 'e') {
      const args = [characterId ?? 0, Number(a), b];
      await this.ctx.db.query(
        value
          ? `INSERT INTO events_state_self (character_id, event_id, letter) VALUES ($1, $2, $3)
             ON CONFLICT DO NOTHING`
          : 'DELETE FROM events_state_self WHERE character_id = $1 AND event_id = $2 AND letter = $3',
        args,
      );
    } else if (characterId === null) {
      await this.ctx.db.query(
        `INSERT INTO events_state_global (kind, id, value) VALUES ($1, $2, $3)
         ON CONFLICT (kind, id) DO UPDATE SET value = EXCLUDED.value`,
        [kind, Number(a), value],
      );
    } else {
      await this.ctx.db.query(
        `INSERT INTO events_state_player (character_id, kind, id, value) VALUES ($1, $2, $3, $4)
         ON CONFLICT (character_id, kind, id) DO UPDATE SET value = EXCLUDED.value`,
        [characterId, kind, Number(a), value],
      );
    }
  }

  /** A test play ended: its copy's whole-server values go. */
  dropCopy(realm: string): void {
    this.copies.delete(realm);
  }

  /** A purged character's values go (design 2.26.7). */
  async purge(characterId: number): Promise<void> {
    this.unload(characterId);
    await this.queue(characterId, async () => {
      await this.ctx.db.query('DELETE FROM events_state_player WHERE character_id = $1', [
        characterId,
      ]);
      await this.ctx.db.query('DELETE FROM events_state_self WHERE character_id = $1', [
        characterId,
      ]);
    });
  }
}
