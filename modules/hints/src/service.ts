import type { ModuleContext } from '@mmorpg/sdk';
import { hintDefs, type HintDef, type Trigger } from './content.js';
import { hintsMessage } from './messages.js';
import type { HintSettings } from './settings.js';

/** What happened: the trigger, and the map reached or the level gained. */
export interface HintEvent {
  on: Trigger;
  map?: number;
  level?: number;
}

/**
 * First-time hints (B9.0). Each hint shows once per character: the row in `hints_seen` is
 * written as it is sent, and only the rows written now are sent, so two events at once
 * (entering a map as the character enters the world) show it once. A hint is marked only
 * while the character's client is connected: one that happens offline (a starting item
 * worn at creation) waits for a time the player can see it.
 */
export class HintService {
  /** The map each character in the world was last placed on (its enter hints read it). */
  private readonly maps = new Map<number, number>();

  constructor(
    private readonly ctx: ModuleContext,
    private readonly settings: () => HintSettings,
  ) {}

  /** The hints a trigger shows, in order, seen or not. */
  hintsFor(event: HintEvent): HintDef[] {
    return [...this.ctx.content.snapshot().all(hintDefs).values()]
      .filter((h) => {
        if (h.shows_on !== event.on) return false;
        if (h.shows_on === 'map') return h.map === event.map;
        if (h.shows_on === 'level') return h.level === null || h.level === event.level;
        return true;
      })
      .sort((a, b) => a.sort_order - b.sort_order || a.id - b.id);
  }

  /** Shows the hints of an event the character has not seen yet; answers their ids. */
  async show(characterId: number, event: HintEvent): Promise<number[]> {
    if (!this.settings().enabled) return [];
    const hints = this.hintsFor(event);
    if (hints.length === 0) return [];
    const conns = this.connectionsOf(characterId);
    if (conns.length === 0) return [];
    const fresh = await this.ctx.db.query<{ hint_id: number }>(
      `INSERT INTO hints_seen (character_id, hint_id)
       SELECT $1, unnest($2::integer[]) ON CONFLICT DO NOTHING RETURNING hint_id`,
      [characterId, hints.map((h) => h.id)],
    );
    const ids = new Set(fresh.map((r) => r.hint_id));
    const shown = hints.filter((h) => ids.has(h.id));
    if (shown.length === 0) return [];
    // The connection may have gone meanwhile: the hints are seen anyway, as a client that
    // comes back resumes where it was.
    for (const conn of this.connectionsOf(characterId)) {
      conn.send(hintsMessage, { hints: shown.map((h) => ({ id: h.id, text: h.text })) });
    }
    return shown.map((h) => h.id);
  }

  /** Where the character was placed (map.changed), for the hints of entering the world. */
  placed(characterId: number, mapId: number): void {
    this.maps.set(characterId, mapId);
  }

  /** The character entered the world: its enter hints, then those of the map it is on. */
  async entered(characterId: number): Promise<number[]> {
    const shown = await this.show(characterId, { on: 'enter' });
    const map = this.maps.get(characterId);
    if (map === undefined) return shown;
    return [...shown, ...(await this.show(characterId, { on: 'map', map }))];
  }

  left(characterId: number): void {
    this.maps.delete(characterId);
  }

  /** Which hints a character has seen. */
  async seen(characterId: number): Promise<number[]> {
    const rows = await this.ctx.db.query<{ hint_id: number }>(
      'SELECT hint_id FROM hints_seen WHERE character_id = $1 ORDER BY hint_id',
      [characterId],
    );
    return rows.map((r) => r.hint_id);
  }

  /** Forgets what a character has seen (a GM, a purge): every hint shows again. */
  async reset(characterId: number): Promise<number> {
    const rows = await this.ctx.db.query(
      'DELETE FROM hints_seen WHERE character_id = $1 RETURNING hint_id',
      [characterId],
    );
    return rows.length;
  }

  private connectionsOf(characterId: number) {
    return this.ctx.connections.list().filter((c) => c.session.characterId === characterId);
  }
}
