import type { Connection, ModuleContext } from '@mmorpg/sdk';
import { progressMessage, resourcesMessage } from './messages.js';
import type { CharacterProgress } from './progress.js';
import type { CharacterStats } from './stats.js';

/**
 * What the HUD's bars show of the player's own character (design 5.1, B5.9): its
 * resources, level and EXP. A change marks the character, and each tick sends the marked
 * ones once (`flush`), so a burst of casts sends one message; entering sends at once.
 */
export class Hud {
  private readonly resources = new Set<number>();
  private readonly progress = new Set<number>();

  constructor(
    private readonly ctx: ModuleContext,
    private readonly stats: CharacterStats,
    private readonly levels: CharacterProgress,
  ) {}

  /** A resource or a maximum changed: the bars go out at the end of the tick. */
  resourcesChanged(characterId: number): void {
    this.resources.add(characterId);
  }

  /** The level or EXP changed. */
  progressChanged(characterId: number): void {
    this.progress.add(characterId);
  }

  /** Sends what changed since the last tick. */
  flush(): void {
    if (this.resources.size === 0 && this.progress.size === 0) return;
    const resources = [...this.resources];
    const progress = [...this.progress];
    this.resources.clear();
    this.progress.clear();
    for (const id of resources) this.sendResources(id);
    for (const id of progress) void this.sendProgress(id);
  }

  /** Both, now: the character entered the world (or a client took it over). */
  async entered(characterId: number): Promise<void> {
    this.resources.delete(characterId);
    this.progress.delete(characterId);
    this.sendResources(characterId);
    await this.sendProgress(characterId);
  }

  private connection(characterId: number): Connection | undefined {
    return this.ctx.connections
      .list()
      .find((c) => c.session.characterId === characterId && c.view !== null);
  }

  private sendResources(characterId: number): void {
    const conn = this.connection(characterId);
    if (!conn) return;
    let lines;
    try {
      lines = this.stats.lines(characterId);
    } catch (err) {
      // Stat definitions that do not compile (an old version): the bars wait for a good one.
      this.ctx.log.warn('HUD resources failed', { characterId, err: String(err) });
      return;
    }
    conn.send(resourcesMessage, {
      resources: lines.map((r) => ({
        key: r.key,
        label: r.label,
        color: r.color,
        slot: Math.max(0, Math.min(255, Math.round(r.hudSlot))),
        value: Math.max(0, Math.round(r.value)),
        max: Math.max(0, Math.round(r.max)),
        icon: r.icon,
        pips: r.pips,
      })),
    });
  }

  private async sendProgress(characterId: number): Promise<void> {
    if (!this.connection(characterId) || !this.stats.ifLoaded(characterId)) return;
    try {
      const p = await this.levels.progress(characterId);
      this.connection(characterId)?.send(progressMessage, p);
    } catch (err) {
      this.ctx.log.warn('HUD progress failed', { characterId, err: String(err) });
    }
  }
}
