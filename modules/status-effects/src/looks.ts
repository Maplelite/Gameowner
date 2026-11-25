import type { EntityId, ModuleContext } from '@mmorpg/sdk';
import { statusLooksMessage } from './messages.js';
import type { StatusService } from './statuses.js';

/**
 * Tells each client how the statuses of what it sees look (B5.9b), in the replicate phase:
 * when an entity with statuses comes into view, and whenever they change. The holder's own
 * client hears it too. What each connection was told is kept until the entity leaves view.
 */
export class StatusSight {
  /** Per connection: each visible entity and the change count it was told. */
  private readonly sent = new Map<string, Map<EntityId, number>>();

  constructor(
    private readonly ctx: ModuleContext,
    private readonly service: StatusService,
  ) {}

  replicate(): void {
    for (const conn of this.ctx.connections.list()) {
      if (!conn.view) continue;
      let sent = this.sent.get(conn.id);
      if (!sent) this.sent.set(conn.id, (sent = new Map()));
      const visible = new Set(this.ctx.interest.visibleTo(conn.id));
      visible.add(conn.view.entity);
      for (const entity of visible) {
        const version = this.service.lookVersion(entity);
        if (version === undefined || sent.get(entity) === version) continue;
        const statuses = this.service.looks(entity);
        // An entity first seen with nothing on needs no message.
        if (statuses.length > 0 || sent.has(entity)) {
          conn.send(statusLooksMessage, { entity, statuses });
        }
        sent.set(entity, version);
      }
      for (const entity of sent.keys()) if (!visible.has(entity)) sent.delete(entity);
    }
  }

  forget(connectionId: string): void {
    this.sent.delete(connectionId);
  }
}
