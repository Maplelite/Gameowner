import type { EntityId, ModuleContext } from '@mmorpg/sdk';
import type { CombatApi } from '@mmorpg/module-combat';
import { summonInfo } from './messages.js';
import type { Summon, SummonsService } from './summons.js';

/**
 * Tells each client which summon an entity is (B5.9b), as mobs does for monsters:
 * `summons.info` once per sight, in the replicate phase after movement's snapshot, with
 * its look, owner, name, level and HP. Later HP comes with combat's `combat.hit` and
 * `combat.healed`.
 */
export class SummonSight {
  /** Per connection: the visible summons it was told about. */
  private readonly sent = new Map<string, Set<EntityId>>();

  constructor(
    private readonly ctx: ModuleContext,
    private readonly service: SummonsService,
  ) {}

  replicate(): void {
    // No summons anywhere: nothing to tell, and nothing new can be in anyone's view.
    if (this.service.size === 0 && this.sent.size === 0) return;
    for (const conn of this.ctx.connections.list()) {
      if (!conn.view) continue;
      let sent = this.sent.get(conn.id);
      if (!sent) this.sent.set(conn.id, (sent = new Set()));
      const visible = new Set(this.ctx.interest.visibleTo(conn.id));
      for (const entity of visible) {
        if (sent.has(entity)) continue;
        const s = this.service.summonOf(entity);
        if (!s) continue;
        conn.send(summonInfo, this.info(entity, s));
        sent.add(entity);
      }
      for (const entity of sent) if (!visible.has(entity)) sent.delete(entity);
    }
  }

  forget(connectionId: string): void {
    this.sent.delete(connectionId);
  }

  private info(entity: EntityId, s: Summon) {
    const health = this.ctx.modules.api<CombatApi>('combat')?.health(entity);
    return {
      entity,
      summon: s.summon,
      owner: s.owner ?? 0,
      name: s.def.name,
      level: Math.max(0, Math.min(65_535, Math.round(s.level))),
      look: s.def.sprite,
      radius: s.def.radius,
      hp: Math.max(0, Math.round(health?.hp ?? s.def.hp)),
      maxHp: Math.max(0, Math.round(health?.max ?? s.def.hp)),
    };
  }
}
