import { iconUrl, parseIcon } from '@mmorpg/shared';
import type { BadgeMark } from './overhead.js';

/**
 * How a badge beside a name looks (B7.6b). A module that gives players badges on the server
 * (honor ranks, B8.1b) adds the look of each id here; the game's editor settings can change
 * how any id looks, per faction too, because each faction's rank badge has its own id.
 */
export interface BadgeDef {
  id: string;
  /** A short mark drawn when there is no picture. */
  text?: string;
  /** A picture from the asset library. */
  icon?: string;
  color?: string;
  /** Its name when hovered. */
  label?: string;
}

/** A path from the asset library as a page URL, or '' when it is not one. */
export function assetUrl(path: string): string {
  const icon = path ? parseIcon(path) : undefined;
  return icon ? iconUrl(icon, import.meta.env.BASE_URL) : '';
}

class PlayerBadges {
  private readonly all = new Map<string, BadgeDef>();

  /** Adds (or replaces) a badge's look. Returns the function that takes it away. */
  add(def: BadgeDef): () => void {
    this.all.set(def.id, def);
    return () => {
      if (this.all.get(def.id) === def) this.all.delete(def.id);
    };
  }

  /**
   * What to draw for an id: the editor's row for it wins over the module's. An id nobody
   * described draws nothing (a badge the client does not know is not guessed at).
   */
  resolve(
    id: string,
    edited: readonly { id: string; label: string; text: string; icon: string; color: string }[],
  ): BadgeMark | undefined {
    const row = edited.find((b) => b.id === id);
    const def = this.all.get(id);
    if (!row && !def) return undefined;
    const text = (row?.text || def?.text || '').slice(0, 3);
    const icon = assetUrl(row?.icon || def?.icon || '');
    if (!text && !icon) return undefined;
    return {
      text,
      icon,
      color: row?.color || def?.color || '#ffd24a',
      label: row?.label || def?.label || '',
    };
  }

  get ids(): string[] {
    return [...this.all.keys()];
  }
}

export const playerBadges = new PlayerBadges();
