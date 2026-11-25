import type { EntityId, ModuleContext } from '@mmorpg/sdk';
import { diedMessage } from './messages.js';

/**
 * Tells a client who lies dead when the body comes into its view (B5.9b). `combat.died`
 * goes to the whole map as the death happens; a client that sees the body only later (a
 * monster's corpse, a player waiting to wake up, someone who just came in) is told then,
 * once per sight, in the replicate phase. Nothing runs while nobody is dead.
 */
export class DeathSight {
  /** The dead, with the map each died on. */
  private readonly dead = new Map<EntityId, string>();
  /** Per connection: the dead it has been told about. */
  private readonly told = new Map<string, Set<EntityId>>();

  constructor(
    private readonly ctx: ModuleContext,
    /** Whether it still lies dead (not revived, not gone). */
    private readonly isDead: (entity: EntityId) => boolean,
  ) {}

  private toldTo(connectionId: string): Set<EntityId> {
    let told = this.told.get(connectionId);
    if (!told) this.told.set(connectionId, (told = new Set()));
    return told;
  }

  /** A death was just told to everyone on its map. */
  died(entity: EntityId, spaceId: string): void {
    this.dead.set(entity, spaceId);
    for (const conn of this.ctx.connections.list()) {
      if (conn.view?.spaceId === spaceId) this.toldTo(conn.id).add(entity);
    }
  }

  replicate(): void {
    if (this.dead.size === 0) return;
    for (const entity of this.dead.keys()) {
      if (this.isDead(entity)) continue;
      // Up again or gone.
      this.dead.delete(entity);
      for (const told of this.told.values()) told.delete(entity);
    }
    if (this.dead.size === 0) return;
    for (const conn of this.ctx.connections.list()) {
      const view = conn.view;
      if (!view) continue;
      // Only maps where someone lies dead.
      let here = false;
      for (const spaceId of this.dead.values()) {
        if (spaceId !== view.spaceId) continue;
        here = true;
        break;
      }
      if (!here) continue;
      const visible = new Set(this.ctx.interest.visibleTo(conn.id));
      const told = this.toldTo(conn.id);
      for (const [entity, spaceId] of this.dead) {
        if (spaceId !== view.spaceId || entity === view.entity) continue;
        // Out of view, it is told again when it comes back.
        if (!visible.has(entity)) told.delete(entity);
        else if (!told.has(entity)) {
          conn.send(diedMessage, { target: entity, killer: 0 });
          told.add(entity);
        }
      }
    }
  }

  forget(connectionId: string): void {
    this.told.delete(connectionId);
  }
}
