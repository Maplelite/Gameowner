import type { EntityId, ModuleContext } from '@mmorpg/sdk';
import type { CombatApi } from '@mmorpg/module-combat';
import { MOB_RANKS, mobInfo } from './messages.js';
import type { Mob, MobsService } from './mobs.js';

/**
 * Tells each client which monster an entity is (B5.9b): `mobs.info` once per sight, in the
 * replicate phase after movement's snapshot, so a monster arrives with its look, name,
 * level and HP. What each connection was told is kept until the entity leaves its view.
 * Later HP comes with combat's `combat.hit` and `combat.healed` (a leash reset, the `heal`
 * state).
 */
export class MobSight {
  /** Per connection: the visible monsters it was told about. */
  private readonly sent = new Map<string, Set<EntityId>>();

  constructor(
    private readonly ctx: ModuleContext,
    private readonly service: MobsService,
  ) {}

  replicate(): void {
    for (const conn of this.ctx.connections.list()) {
      if (!conn.view) continue;
      let sent = this.sent.get(conn.id);
      if (!sent) this.sent.set(conn.id, (sent = new Set()));
      const visible = new Set(this.ctx.interest.visibleTo(conn.id));
      for (const entity of visible) {
        if (sent.has(entity)) continue;
        const m = this.service.mobOf(entity);
        if (!m) continue;
        conn.send(mobInfo, this.info(entity, m));
        sent.add(entity);
      }
      for (const entity of sent) if (!visible.has(entity)) sent.delete(entity);
    }
  }

  forget(connectionId: string): void {
    this.sent.delete(connectionId);
  }

  private info(entity: EntityId, m: Mob) {
    const health = this.ctx.modules.api<CombatApi>('combat')?.health(entity);
    const rank = m.def.boss ? 'boss' : m.def.mini_boss ? 'mini_boss' : 'normal';
    return {
      entity,
      mob: m.mob,
      name: m.def.name,
      level: m.level,
      look: m.def.sprite,
      rank: MOB_RANKS.indexOf(rank),
      radius: m.def.radius,
      hp: Math.max(0, Math.round(health?.hp ?? m.def.hp)),
      maxHp: Math.max(0, Math.round(health?.max ?? m.def.hp)),
    };
  }
}
