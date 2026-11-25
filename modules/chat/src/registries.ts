import type { RateLimit } from '@mmorpg/sdk';
import type { ChatError } from './strings.js';

/** Who speaks, as channels and slash commands see them. */
export interface Speaker {
  characterId: number;
  accountId: number;
  name: string;
  /** The map space it stands in now (null between maps), and its entity there. */
  spaceId: string | null;
  entity: number;
  /** A test play's character (B4.8b): it talks with test play characters only. */
  test: boolean;
  /** Its session's roles, for GM commands. */
  roles: readonly string[];
}

/**
 * A line or a command refused, with the string key that says why (`chat.error.<code>` for
 * chat's own; a module's command may use its own key) and its parameters.
 */
export class ChatRefusal extends Error {
  readonly key: string;

  constructor(
    code: ChatError | `${string}.${string}`,
    readonly params: Record<string, string | number> = {},
  ) {
    const key = code.includes('.') ? code : `chat.error.${code}`;
    super(key);
    this.key = key;
  }
}

/** Removes what was registered; call it from the registering module's stop(). */
export type Unregister = () => void;

/**
 * A channel a module adds (design 2.14.2: "other modules register theirs"): who sees it
 * (`joined`), who may speak (`canSpeak`), who hears a line (`audience`, character ids: a
 * range is the module's to work out from the speaker's space and entity), its colour, its
 * slash command and its pace. Group channels need none of this: every group kind in
 * characters' groups is one (Review D4).
 */
export interface ChannelDef {
  id: string;
  module: string;
  /** The string key of its name in the chat box. */
  label: string;
  /** `#rrggbb`. */
  color: string;
  /** The slash command that speaks there (`/trade hello`), without the slash. */
  command?: string;
  /** How fast one player may speak there; the group pace by default. */
  rateLimit?: RateLimit;
  /** Whether the channel shows in the character's chat box; always by default. */
  joined?(characterId: number): boolean;
  /** Why the speaker may not speak there, or null when it may. */
  canSpeak?(speaker: Speaker): ChatRefusal | null;
  /** The characters who hear the speaker's line, the speaker included. */
  audience(speaker: Speaker): Iterable<number>;
}

/** Channel ids chat keeps for itself. */
export const BUILT_IN_CHANNELS = ['map', 'world', 'whisper', 'system'] as const;

/** The channels modules registered, by id. */
export class Channels {
  private readonly entries = new Map<string, ChannelDef>();

  register(def: ChannelDef): Unregister {
    if ((BUILT_IN_CHANNELS as readonly string[]).includes(def.id) || this.entries.has(def.id)) {
      throw new Error(`chat channel ${def.id} is already registered`);
    }
    if (!/^[a-z][a-z0-9-]{0,31}$/.test(def.id)) throw new Error(`bad chat channel id ${def.id}`);
    this.entries.set(def.id, def);
    return () => {
      if (this.entries.get(def.id) === def) this.entries.delete(def.id);
    };
  }

  get(id: string): ChannelDef | undefined {
    return this.entries.get(id);
  }

  list(): ChannelDef[] {
    return [...this.entries.values()];
  }
}

/** What a slash command gets: who typed it, the rest of the line, and ways to answer. */
export interface SlashCall {
  speaker: Speaker;
  /** The text after the command's name, trimmed. */
  args: string;
  /**
   * Speaks as the player in a channel (`whisper` with `to`): its mute, pace, filter and
   * length rules apply, and a refusal is told to the player.
   */
  say(channel: string, text: string, options?: { to?: string; emote?: boolean }): Promise<void>;
  /** Answers the player alone with a system line: a string key and its parameters. */
  reply(key: string, params?: Record<string, string | number>): void;
}

/**
 * A slash command (design 2.14.2: "slash commands come from the command registry, so
 * modules add their own"). A command with a `permission` (a GM's, such as `gm.chat`)
 * exists only for players whose roles grant it: to everyone else it is unknown, and `/help`
 * does not list it. `run` may throw a `ChatRefusal`.
 */
export interface SlashCommandDef {
  /** Lowercase, without the slash: `w`. */
  name: string;
  /** Other names for it: `whisper`, `tell`. */
  aliases?: string[];
  module: string;
  /** The string key of its line in `/help`. */
  usage: string;
  permission?: string;
  run(call: SlashCall): void | Promise<void>;
}

/** Slash commands by name and alias. */
export class SlashCommands {
  private readonly byName = new Map<string, SlashCommandDef>();
  private readonly defs: SlashCommandDef[] = [];

  register(def: SlashCommandDef): Unregister {
    const names = [def.name, ...(def.aliases ?? [])];
    for (const n of names) {
      if (!/^[a-z?][a-z0-9-]{0,23}$/.test(n)) throw new Error(`bad slash command name ${n}`);
      if (this.byName.has(n)) throw new Error(`slash command /${n} is already registered`);
    }
    for (const n of names) this.byName.set(n, def);
    this.defs.push(def);
    return () => this.drop(def);
  }

  /** Removes a command (its unregister does the same). */
  drop(def: SlashCommandDef): void {
    for (const n of [def.name, ...(def.aliases ?? [])]) {
      if (this.byName.get(n) === def) this.byName.delete(n);
    }
    const i = this.defs.indexOf(def);
    if (i >= 0) this.defs.splice(i, 1);
  }

  find(name: string): SlashCommandDef | undefined {
    return this.byName.get(name);
  }

  /** Every command, in the order they were registered. */
  list(): SlashCommandDef[] {
    return [...this.defs];
  }
}
