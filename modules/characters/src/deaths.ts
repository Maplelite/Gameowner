import type { EntityId, EntityKilled, ModuleContext } from '@mmorpg/sdk';
import { deathMessage } from './messages.js';
import type { CharacterProgress } from './progress.js';
import { OrderedRegistry } from './registries.js';
import { settingsSchema, type CharacterSettings } from './settings.js';

/**
 * Where a revived character wakes up (design 5.2.4): where it fell, the map's own spawn
 * point, or the nearest town (the spawn point of its map's `return_map`).
 */
export type RevivePlace = 'here' | 'spawn' | 'town';

export const REVIVE_PLACES: readonly RevivePlace[] = ['town', 'spawn', 'here'];

/**
 * What brings a character back to life (Review D40). Only combat changes HP (Review D13),
 * and combat depends on characters, so characters asks through this and combat registers
 * one; with no provider nobody dies, so nothing needs one.
 */
export interface LifeProvider {
  /**
   * Brings a dead character back at `place` with `hpPercent` of its HP, with the revive
   * blink. False when it is not dead or not in the world.
   */
  revive(characterId: number, hpPercent: number, place: RevivePlace): boolean;
  /** Fills a living character's HP to its maximum (a level-up's refill). */
  refill(characterId: number): void;
  /** Whether the character is in the world and dead. */
  dead(characterId: number): boolean;
  /**
   * Where a revive at `place` really puts the character, for the death box: `town` on a map
   * with no town to go to is its own start (`spawn`). Undefined: not this provider's.
   */
  wakesAt(characterId: number, place: RevivePlace): RevivePlace | undefined;
}

/** The providers of life; the first that answers acts. */
export class Life extends OrderedRegistry<LifeProvider> {
  revive(characterId: number, hpPercent: number, place: RevivePlace): boolean {
    return this.entries.some((e) => e.value.revive(characterId, hpPercent, place));
  }

  refill(characterId: number): void {
    for (const e of this.entries) e.value.refill(characterId);
  }

  dead(characterId: number): boolean {
    return this.entries.some((e) => e.value.dead(characterId));
  }

  wakesAt(characterId: number, place: RevivePlace): RevivePlace {
    for (const e of this.entries) {
      const at = e.value.wakesAt(characterId, place);
      if (at) return at;
    }
    return place;
  }
}

/**
 * Chooses where one death wakes up (design 5.2.4 step 3): pvp in its zones (B8), a
 * battleground. Undefined passes; with no answer, the `respawnAt` setting.
 */
export type RespawnRule = (death: EntityKilled) => RevivePlace | undefined;

/** A player who is dead now, until it wakes up or is revived. */
interface Down {
  entity: EntityId;
  /** The death; undefined for a character that came back dead (saved with no HP). */
  death: EntityKilled | undefined;
  /** The EXP the death costs, being taken: a respawn waits for it (design 5.2.4 order). */
  penalty: Promise<number>;
  /** What it cost, once known. */
  expLost: number;
  /** Server time it wakes up by itself; Infinity waits for it to ask. */
  autoAt: number;
  /** A respawn is under way. */
  waking: boolean;
}

/**
 * Player deaths (design 5.2.4; owner, pve-death-respawn): when a player dies, in this
 * order, the death penalty modifiers and the EXP loss (`progress.onDeath`), then the
 * respawn: at the player's request (the death box's button, `characters.respawn`) or after
 * `autoRespawnSeconds`, it wakes up where a respawn rule or the `respawnAt` setting says (the
 * nearest town by default) with `respawnHpPercent` of its HP. `revive` is the one call
 * skills and items use to bring a character back. Nothing drops on death.
 */
export class Deaths {
  readonly life = new Life();
  readonly rules = new OrderedRegistry<RespawnRule>();
  private readonly down = new Map<number, Down>();

  constructor(
    private readonly ctx: ModuleContext,
    private readonly progress: CharacterProgress,
    // Read at each call, so a test can move the clock.
    private readonly now: () => number = () => Date.now(),
  ) {}

  private settings(): Promise<CharacterSettings> {
    return this.ctx.settings.get(settingsSchema);
  }

  /** Whether the character is dead now (in the world). */
  isDead(characterId: number): boolean {
    return this.down.has(characterId);
  }

  /** The EXP the character's death cost, once known; undefined when it is not dead. */
  expLost(characterId: number): number | undefined {
    return this.down.get(characterId)?.expLost;
  }

  /**
   * A player died (`entity.killed` with a character): the penalty modifiers scale the
   * configured EXP loss, which is taken now, and the client hears what it cost.
   */
  onKilled(death: EntityKilled): void {
    const id = death.characterId;
    if (id === undefined) return;
    const penalty = this.progress.onDeath(death).catch((err: unknown) => {
      this.ctx.log.error('death penalty failed', { characterId: id, err: String(err) });
      return 0;
    });
    const entry: Down = {
      entity: death.target,
      death,
      penalty,
      expLost: 0,
      autoAt: Infinity,
      waking: false,
    };
    const at = this.now();
    this.down.set(id, entry);
    void penalty
      .then(async (lost) => {
        entry.expLost = lost;
        const s = await this.settings();
        if (this.down.get(id) !== entry) return;
        if (s.autoRespawnSeconds > 0) entry.autoAt = at + s.autoRespawnSeconds * 1000;
        this.tell(id, entry, s);
      })
      .catch((err: unknown) =>
        this.ctx.log.warn('telling a death failed', { characterId: id, err: String(err) }),
      );
  }

  /**
   * A character entered the world. One that left dead (saved with no HP) wakes up now, as
   * after its death; a client taking over a character still lying dead hears of it again.
   */
  async onEntered(
    characterId: number,
    entity: EntityId | undefined,
    resumed: boolean,
  ): Promise<void> {
    const entry = this.down.get(characterId);
    if (entry) {
      if (resumed) this.tell(characterId, entry, await this.settings());
      return;
    }
    if (entity === undefined || !this.life.dead(characterId)) return;
    this.down.set(characterId, {
      entity,
      death: undefined,
      penalty: Promise.resolve(0),
      expLost: 0,
      autoAt: Infinity,
      waking: false,
    });
    await this.respawn(characterId);
  }

  /** Revived (a skill, an item, a respawn) or gone: no longer dead here. */
  forget(characterId: number): void {
    this.down.delete(characterId);
  }

  /**
   * The dead player wakes up (its request, or the time ran out): after the EXP loss is
   * taken, where a respawn rule or the `respawnAt` setting says, with `respawnHpPercent`
   * of its HP. False when it is not dead, already waking, or nothing could revive it.
   */
  async respawn(characterId: number): Promise<boolean> {
    const entry = this.down.get(characterId);
    if (!entry || entry.waking) return false;
    entry.waking = true;
    try {
      await entry.penalty;
      const s = await this.settings();
      if (this.down.get(characterId) !== entry) return false;
      return this.revive(characterId, s.respawnHpPercent, this.placeFor(entry, s));
    } finally {
      entry.waking = false;
    }
  }

  /**
   * Brings a dead character back (design 5.2.4: the one call skills and items use): with
   * `hpPercent` of its HP at `place`, through the life provider (combat). False when it is
   * not dead or not in the world.
   */
  revive(characterId: number, hpPercent: number, place: RevivePlace = 'here'): boolean {
    const percent = Math.min(100, Math.max(1, hpPercent));
    const revived = this.life.revive(characterId, percent, place);
    if (revived) this.down.delete(characterId);
    return revived;
  }

  /** The dead character an entity is, for effects that name their target. */
  characterOf(entity: EntityId): number | undefined {
    for (const [id, d] of this.down) if (d.entity === entity) return id;
    return undefined;
  }

  /** Wakes those whose time ran out (`autoRespawnSeconds`); a tick system calls it. */
  step(): void {
    if (this.down.size === 0) return;
    const now = this.now();
    for (const [id, d] of this.down) {
      if (d.waking || now < d.autoAt) continue;
      // Tried once a second while nothing can revive it (it goes when it wakes).
      d.autoAt = now + 1000;
      void this.respawn(id).catch((err: unknown) =>
        this.ctx.log.error('waking a dead player failed', { characterId: id, err: String(err) }),
      );
    }
  }

  private placeFor(entry: Down, s: CharacterSettings): RevivePlace {
    if (entry.death) {
      for (const name of this.rules.names()) {
        const place = this.rules.find(name)!(entry.death);
        if (place) return place;
      }
    }
    return s.respawnAt;
  }

  /**
   * Tells the player's client what the death cost and where it really wakes up (the life
   * provider knows the map: `town` with no town to go to is the map's start).
   */
  private tell(characterId: number, entry: Down, s: CharacterSettings): void {
    const conn = this.ctx.connections
      .list()
      .find((c) => c.session.characterId === characterId && c.view !== null);
    const autoMs = Number.isFinite(entry.autoAt) ? Math.max(0, entry.autoAt - this.now()) : 0;
    conn?.send(deathMessage, {
      expLost: entry.expLost,
      place: this.life.wakesAt(characterId, this.placeFor(entry, s)),
      autoMs: Math.round(autoMs),
    });
  }
}
