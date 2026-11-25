import type { MessageDef } from '@mmorpg/sdk';
import {
  askProfile,
  profileMessage,
  rosterMessage,
  shareGear,
  styleMessage,
  type ProfileView,
  type RosterEntry,
  type StyleView,
} from './messages.js';

/**
 * The browser half of players (B7.6b): the players on the map with the facts others add,
 * profile requests, and the player's choice to share their gear. The server decides
 * everything. No server code, so client-web can bundle it.
 */
export * from './messages.js';
export { PLAYER_STRINGS } from './strings.js';

/** The part of client-core's GameClient this needs. */
export interface PlayersNet {
  on<T>(def: MessageDef<T>, handler: (payload: T) => void): () => void;
  send<T>(def: MessageDef<T>, payload: T): void;
  flush(): void;
}

/** A player on the map; `facts` is a plain record of what others added. */
export interface Nearby {
  character: number;
  entity: number;
  name: string;
  level: number;
  facts: Readonly<Record<string, string>>;
  /** A staff role's name colour and box colour ('' for a plain player). */
  text: string;
  box: string;
  /** A worn label ring's picture and colour ('' for none). */
  frame: string;
  frameColor: string;
  /** Badge ids modules gave; the client's badge registry knows how each looks. */
  badges: readonly string[];
}

/** The look until the server says: the same as the settings' defaults. */
export const DEFAULT_STYLE: StyleView = {
  colors: {
    self: '#ffe9a8',
    other: '#f4f1e8',
    party: '#7fd6ff',
    friend: '#8dff8d',
    guild: '#c9d6ff',
  },
  textSize: 11,
  boxColor: '#0c0e14',
  boxOpacity: 0.62,
  showLevel: false,
  showGuild: true,
  defaults: { mine: true, others: true, monsters: true, badges: true },
  badgesOn: true,
  badges: [],
};

/** Reads the style message; anything unreadable leaves the defaults. */
export function parseStyle(json: string): StyleView {
  try {
    const v = JSON.parse(json) as Partial<StyleView>;
    return {
      ...DEFAULT_STYLE,
      ...v,
      colors: { ...DEFAULT_STYLE.colors, ...v.colors },
      defaults: { ...DEFAULT_STYLE.defaults, ...v.defaults },
      badges: Array.isArray(v.badges) ? v.badges : [],
    };
  } catch {
    return DEFAULT_STYLE;
  }
}

const toNearby = (e: RosterEntry): Nearby => {
  const facts: Record<string, string> = {};
  for (const f of e.facts) facts[f.key] = f.value;
  return {
    character: e.character,
    entity: e.entity,
    name: e.name,
    level: e.level,
    facts,
    text: e.text,
    box: e.box,
    frame: e.frame,
    frameColor: e.frameColor,
    badges: e.badges,
  };
};

/** The players on the player's map, the profiles asked for, and the gear choice. */
export class PlayersClient {
  private readonly byEntity = new Map<number, Nearby>();
  private readonly byCharacter = new Map<number, Nearby>();
  private readonly changeFns = new Set<() => void>();
  private readonly profileFns = new Set<(profile: ProfileView) => void>();
  private readonly stops: (() => void)[] = [];
  /** How the game wants name tags drawn (the editor's settings). */
  style: StyleView = DEFAULT_STYLE;
  private readonly styleFns = new Set<() => void>();

  constructor(private readonly net: PlayersNet) {
    this.stops.push(
      net.on(rosterMessage, (m) => {
        if (m.full) {
          this.byEntity.clear();
          this.byCharacter.clear();
        }
        for (const id of m.gone) {
          const old = this.byCharacter.get(id);
          if (old) this.byEntity.delete(old.entity);
          this.byCharacter.delete(id);
        }
        for (const e of m.set) {
          const old = this.byCharacter.get(e.character);
          if (old && old.entity !== e.entity) this.byEntity.delete(old.entity);
          const n = toNearby(e);
          this.byCharacter.set(n.character, n);
          this.byEntity.set(n.entity, n);
        }
        for (const fn of this.changeFns) fn();
      }),
      net.on(styleMessage, (m) => {
        this.style = parseStyle(m.json);
        for (const fn of this.styleFns) fn();
        for (const fn of this.changeFns) fn();
      }),
      net.on(profileMessage, (p) => {
        for (const fn of this.profileFns) fn(p);
      }),
    );
  }

  /** The player whose body is this entity, or undefined (monsters, NPCs, nobody). */
  ofEntity(entity: number): Nearby | undefined {
    return this.byEntity.get(entity);
  }

  ofCharacter(character: number): Nearby | undefined {
    return this.byCharacter.get(character);
  }

  /** Everyone on the map, the player too. */
  all(): IterableIterator<Nearby> {
    return this.byCharacter.values();
  }

  get count(): number {
    return this.byCharacter.size;
  }

  /** Called when the list changes. Returns the stop. */
  onChange(fn: () => void): () => void {
    this.changeFns.add(fn);
    return () => this.changeFns.delete(fn);
  }

  /** Called when the game's tag look arrives or changes. Returns the stop. */
  onStyle(fn: () => void): () => void {
    this.styleFns.add(fn);
    return () => this.styleFns.delete(fn);
  }

  /** Called with each profile answer (or refusal). Returns the stop. */
  onProfile(fn: (profile: ProfileView) => void): () => void {
    this.profileFns.add(fn);
    return () => this.profileFns.delete(fn);
  }

  askProfile(character: number): void {
    this.net.send(askProfile, { character });
    this.net.flush();
  }

  /** Tells the server whether others may see the worn gear. */
  setShareGear(on: boolean): void {
    this.net.send(shareGear, { on });
    this.net.flush();
  }

  dispose(): void {
    for (const stop of this.stops.splice(0)) stop();
    this.changeFns.clear();
    this.styleFns.clear();
    this.profileFns.clear();
  }
}
