import { FIRST_MODULE_MESSAGE_ID } from '@mmorpg/shared';
import type { Connection, MessageDef } from '@mmorpg/sdk';
import type { Ownership } from '../owner.js';

export interface MessageEntry {
  id: number;
  def: MessageDef<unknown>;
  owner: string;
  handlers: Set<(conn: Connection, payload: unknown) => void>;
}

/**
 * Message types by namespace (design 2.1). Ids are assigned on first registration and
 * kept for the life of the process, so a hot-reloaded module keeps its ids and
 * connected clients stay valid.
 */
export class MessageRegistry {
  private nextId = FIRST_MODULE_MESSAGE_ID;
  private readonly byName = new Map<string, MessageEntry>();
  private readonly byId = new Map<number, MessageEntry>();
  private readonly retired = new Map<string, number>();

  constructor(private readonly ownership: Ownership) {}

  register(owner: string, def: MessageDef<unknown>): MessageEntry {
    if (!def.name.startsWith(`${owner}.`)) {
      throw new Error(`message "${def.name}" must be in the "${owner}." namespace`);
    }
    if (this.byName.has(def.name)) throw new Error(`message ${def.name} is already registered`);
    if (this.nextId > 0xffff) throw new Error('message id space exhausted');
    const id = this.retired.get(def.name) ?? this.nextId++;
    const entry: MessageEntry = { id, def, owner, handlers: new Set() };
    this.byName.set(def.name, entry);
    this.byId.set(id, entry);
    this.ownership.add(owner, () => {
      this.byName.delete(def.name);
      this.byId.delete(id);
      this.retired.set(def.name, id);
    });
    return entry;
  }

  byMessage(def: MessageDef<unknown>): MessageEntry {
    const entry = this.byName.get(def.name);
    if (!entry || entry.def !== def) {
      // Same name re-registered by a reloaded module: match by name.
      if (entry && entry.def.name === def.name) return entry;
      throw new Error(`message ${def.name} is not registered`);
    }
    return entry;
  }

  get(id: number): MessageEntry | undefined {
    return this.byId.get(id);
  }

  table(): { id: number; name: string }[] {
    return [...this.byId.values()]
      .map((e) => ({ id: e.id, name: e.def.name }))
      .sort((a, b) => a.id - b.id);
  }
}
