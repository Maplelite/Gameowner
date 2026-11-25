import type { EntityId, ModuleContext } from '@mmorpg/sdk';
import { npcInfo } from './messages.js';
import type { NpcsService } from './service.js';

/**
 * Tells each client which NPC an entity is (`npcs.info`), once per sight, in the replicate
 * phase after movement's snapshot, so an NPC arrives with its look and name. What a player
 * sees of it (its marker, and whether it is shown at all) is worked out for that player;
 * `refresh` works it out again and sends what changed (a marker provider, a quest step).
 */
export class NpcSight {
  /** Per connection: the visible NPCs it was told about, with what it was told. */
  private readonly sent = new Map<string, Map<EntityId, string>>();
  private all = false;
  private readonly characters = new Set<number>();

  constructor(
    private readonly ctx: ModuleContext,
    private readonly service: NpcsService,
  ) {}

  /** What a player (or everyone) sees of NPCs is worked out again on the next replicate. */
  refresh(characterId: number | undefined): void {
    if (characterId === undefined) this.all = true;
    else this.characters.add(characterId);
  }

  replicate(): void {
    for (const conn of this.ctx.connections.list()) {
      const view = conn.view;
      const characterId = conn.session.characterId;
      if (!view || characterId === null) continue;
      let sent = this.sent.get(conn.id);
      if (!sent) this.sent.set(conn.id, (sent = new Map()));
      const again = this.all || this.characters.has(characterId);
      const visible = new Set(this.ctx.interest.visibleTo(conn.id));
      for (const entity of visible) {
        const was = sent.get(entity);
        if (was !== undefined && !again) continue;
        const npc = this.service.npcOf(entity);
        if (!npc) continue;
        const info = this.service.infoFor({ characterId, entity: view.entity }, npc);
        const said = `${info.marker}:${info.shown ? 1 : 0}`;
        if (said === was) continue;
        conn.send(npcInfo, info);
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
