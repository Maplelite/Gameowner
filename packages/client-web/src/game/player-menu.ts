import { create } from 'zustand';
import type { ProfileView } from '@mmorpg/module-players/client';

/**
 * A player as the menu and the name tags know them: the character, the body on the map,
 * the name and level, and the facts other modules added on the server (`party`: the
 * party's id, `guild`: the guild's name).
 */
export interface PlayerRef {
  character: number;
  entity: number;
  name: string;
  level: number;
  facts: Readonly<Record<string, string>>;
}

/**
 * One entry of the player menu (B7.6b). A module adds its own with `playerActions.add`, with
 * a check that says whether it applies to this player right now; the menu never names a
 * module. The menu only hides: the server still checks every action and a refusal shows the
 * server's reason.
 */
export interface PlayerAction {
  id: string;
  /** The entry's text, a string key. */
  label: string;
  /** Lower comes first. */
  order: number;
  applies(player: PlayerRef): boolean;
  run(player: PlayerRef): void;
}

/** The entries modules registered. */
class PlayerActions {
  private readonly all = new Map<string, PlayerAction>();

  /** Adds (or replaces) an entry. Returns the function that takes it away. */
  add(action: PlayerAction): () => void {
    this.all.set(action.id, action);
    return () => {
      if (this.all.get(action.id) === action) this.all.delete(action.id);
    };
  }

  /** The entries that apply to a player now, in order. */
  for(player: PlayerRef): PlayerAction[] {
    return [...this.all.values()]
      .filter((a) => {
        try {
          return a.applies(player);
        } catch {
          return false;
        }
      })
      .sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));
  }

  get ids(): string[] {
    return [...this.all.keys()];
  }
}

export const playerActions = new PlayerActions();

/**
 * Colours for names (party members, friends): a module adds a check that gives the colour
 * for a player, or nothing. The first in order that answers wins. The answer is `party` or
 * `friend` (the game's colours for them, set in the editor's settings) or a #rrggbb colour.
 */
export interface PlayerTone {
  id: string;
  order: number;
  colorOf(player: PlayerRef): string | undefined;
}

class PlayerTones {
  private readonly all = new Map<string, PlayerTone>();
  private sorted: PlayerTone[] = [];

  add(tone: PlayerTone): () => void {
    this.all.set(tone.id, tone);
    this.sorted = [...this.all.values()].sort((a, b) => a.order - b.order);
    return () => {
      if (this.all.get(tone.id) !== tone) return;
      this.all.delete(tone.id);
      this.sorted = [...this.all.values()].sort((a, b) => a.order - b.order);
    };
  }

  colorOf(player: PlayerRef): string | undefined {
    for (const tone of this.sorted) {
      const color = tone.colorOf(player);
      if (color) return color;
    }
    return undefined;
  }
}

export const playerTones = new PlayerTones();

interface PlayerUi {
  /** The players client is running (the server runs the players module). */
  ready: boolean;
  /** Counts roster changes, so the menu draws again. */
  version: number;
  /** A player on the map by character id (the players client). */
  lookup(character: number): PlayerRef | undefined;
  /** The open menu: whose, and where the click was (CSS pixels of the page). */
  menu: { character: number; x: number; y: number } | null;
  /** The profile window: open, and the answer once it came (null while loading). */
  profile: { character: number; view: ProfileView | null } | null;
  openMenu(character: number, at: { x: number; y: number }): void;
  closeMenu(): void;
  openProfile(character: number): void;
  setProfile(view: ProfileView): void;
  closeProfile(): void;
}

export const usePlayerUi = create<PlayerUi>((set, get) => ({
  ready: false,
  version: 0,
  lookup: () => undefined,
  menu: null,
  profile: null,
  openMenu: (character, at) => set({ menu: { character, x: at.x, y: at.y } }),
  closeMenu: () => {
    if (get().menu) set({ menu: null });
  },
  openProfile: (character) => set({ profile: { character, view: null }, menu: null }),
  setProfile: (view) => {
    const p = get().profile;
    if (p && p.character === view.character) set({ profile: { ...p, view } });
  },
  closeProfile: () => {
    if (get().profile) set({ profile: null });
  },
}));
