import type { EntityId, ModuleContext, TickInfo } from '@mmorpg/sdk';
import { eventInfo } from './messages.js';
import type { EventsService } from './service.js';

/**
 * Tells each client what each event it sees is for its player (`events.info`), in the
 * replicate phase after movement's snapshot: the first time it comes into view, and again
 * whenever its page, look or collision changed for that player. Pages are worked out again
 * for everyone every few ticks (a key picked up), and at once for a player whose values
 * changed (`refresh`).
 */
export class EventSight {
  /** Per connection: the visible events it was told about, with what it was told. */
  private readonly sent = new Map<string, Map<EntityId, string>>();
  private all = false;
  private readonly characters = new Set<number>();

  constructor(
    private readonly ctx: ModuleContext,
    private readonly service: EventsService,
  ) {}

  refresh(characterId: number | undefined): void {
    if (characterId === undefined) this.all = true;
    else this.characters.add(characterId);
  }

  replicate(tick: TickInfo): void {
    const everyone = this.all || this.service.sightTick(tick);
    for (const conn of this.ctx.connections.list()) {
      const viewer = this.service.viewerFor(conn);
      if (!viewer) continue;
      let sent = this.sent.get(conn.id);
      if (!sent) this.sent.set(conn.id, (sent = new Map()));
      const again = everyone || this.characters.has(viewer.characterId);
      const visible = new Set(this.ctx.interest.visibleTo(conn.id));
      for (const entity of visible) {
        const was = sent.get(entity);
        if (was !== undefined && !again) continue;
        if (!this.service.eventOf(entity)) continue;
        const info = this.service.infoFor(viewer.characterId, viewer, entity, again);
        if (!info) continue;
        const said = JSON.stringify(info);
        if (said === was) continue;
        conn.send(eventInfo, info);
        sent.set(entity, said);
      }
      for (const entity of sent.keys()) if (!visible.has(entity)) sent.delete(entity);
    }
    this.all = false;
    this.characters.clear();
  }

  forget(connectionId: string): void {
    this.sent.delete(connectionId);
  }
}
