import type { EntityKilled, ModuleContext } from '@mmorpg/sdk';
import type { CharactersApi } from '@mmorpg/module-characters';
import { InventoryFailure } from './errors.js';
import type { InventoryService } from './service.js';
import type { InventorySettings } from './settings.js';

/**
 * What the bag gives and takes at deaths and level-ups (B6.3): the protection charm (owner,
 * pve-death-respawn: a charm item prevents the EXP loss; design 5.2.4, inventory registers
 * the protection item check) and the gift boxes at milestone levels (owner,
 * level-up-rewards). Both are settings: `deathCharms` and `levelGifts`.
 */
export class BagRewards {
  constructor(
    private readonly ctx: ModuleContext,
    private readonly service: InventoryService,
    private readonly settings: () => InventorySettings,
  ) {}

  private characters(): CharactersApi {
    return this.ctx.modules.api<CharactersApi>('characters')!;
  }

  /**
   * characters' death penalty: a charm in the bag is used up, the first of `deathCharms`
   * the character has, and the death costs no EXP (0). A character with no EXP to lose uses
   * none up. No charm: passes.
   */
  async charm(death: EntityKilled): Promise<number | undefined> {
    const id = death.characterId;
    const charms = this.settings().deathCharms;
    if (id === undefined || charms.length === 0) return undefined;
    if ((await this.characters().progress.progress(id)).exp <= 0) return undefined;
    for (const item of charms) {
      if (this.service.countLoaded(id, item) <= 0) continue;
      try {
        await this.service.remove(id, item, 1, { reason: 'charm', other: 'gone' });
        return 0;
      } catch (err) {
        // Gone meanwhile (a trade, a drop): the next charm, or the EXP is lost.
        if (!(err instanceof InventoryFailure)) throw err;
      }
    }
    return undefined;
  }

  /**
   * characters' level reward: a level with a gift is noted as reached, and every gift the
   * character has waiting goes in its bag.
   */
  async leveled(characterId: number, level: number): Promise<void> {
    if (!this.settings().levelGifts.some((g) => g.level === level)) return;
    await this.ctx.db.query(
      `INSERT INTO inventory_level_gifts (character_id, level) VALUES ($1, $2)
       ON CONFLICT DO NOTHING`,
      [characterId, level],
    );
    await this.giveWaiting(characterId);
  }

  /**
   * Puts the gifts of levels reached and not given yet in the bag, each in one transaction
   * with its row, so it is given once even when a level-up and an entry race. A bag too
   * full is mailed when mail is on (the overflow registry), else the gift waits (tried again
   * when the character next enters the world); a gift taken out of the settings waits too.
   */
  async giveWaiting(characterId: number): Promise<number[]> {
    const gifts = this.settings().levelGifts;
    if (gifts.length === 0) return [];
    const waiting = await this.ctx.db.query<{ level: number }>(
      `SELECT level FROM inventory_level_gifts WHERE character_id = $1 AND NOT given
       ORDER BY level`,
      [characterId],
    );
    const given: number[] = [];
    for (const { level } of waiting) {
      const gift = gifts.find((g) => g.level === level);
      if (!gift) continue;
      let mailed = false;
      try {
        const done = await this.ctx.db.transaction(async (tx) => {
          const [row] = await tx.query(
            `UPDATE inventory_level_gifts SET given = true, at = now()
             WHERE character_id = $1 AND level = $2 AND NOT given RETURNING level`,
            [characterId, level],
          );
          if (!row) return false;
          const stacks = gift.items.map((i) => ({ item: i.item, quantity: i.quantity }));
          try {
            await this.service.add(characterId, stacks, {
              reason: 'level-gift',
              other: 'made',
              tx,
            });
          } catch (err) {
            // No room: mail (B6.4) takes it in this same transaction, else the gift waits.
            if (!(err instanceof InventoryFailure) || err.code !== 'bag_full') throw err;
            const taken = await this.service.overflow.offer({
              characterId,
              stacks,
              reason: 'level-gift',
              tx,
            });
            if (!taken) throw err;
            mailed = true;
          }
          return true;
        });
        if (done) given.push(level);
        if (done && mailed) this.ctx.log.info('a level gift was mailed', { characterId, level });
      } catch (err) {
        if (!(err instanceof InventoryFailure)) throw err;
        this.ctx.log.info('a level gift waits', { characterId, level, reason: err.code });
      } finally {
        // The bag in memory and the client follow what committed.
        await this.service.changed(characterId);
      }
    }
    return given;
  }
}
