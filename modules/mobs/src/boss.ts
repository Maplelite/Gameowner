import type { Connection, EntityId, EntityKilled, ModuleContext } from '@mmorpg/sdk';
import type { MapInstance } from '@mmorpg/module-core-world';
import { bossDefs, type BossDef, type BossEffect } from './boss-content.js';
import type { MobDef } from './content.js';
import { bossBar, bossShout } from './messages.js';
import type { Mob, MobsService } from './mobs.js';

/**
 * One boss's fight (B8.4), kept on the monster: the phase it is in (an index into its
 * definition, counted from 0), when the fight began, what already fired, its adds, and which
 * players have its HP bar on screen. Runtime only; a boss that gives up starts over.
 */
export interface BossRun {
  def: BossDef;
  phase: number;
  /** Server time the fight began (a target was chosen); null while it waits. */
  started: number | null;
  enraged: boolean;
  /** Add calls already made, as `phase:index`. */
  fired: Set<string>;
  /** When the phase's next wave is due. */
  waveAt: number;
  /** Monsters this boss called, alive or not yet noticed dead. */
  adds: Set<EntityId>;
  /** Connections that have its bar, and what they were last told. */
  shown: Set<string>;
  barAt: number;
  last: string;
}

/**
 * The boss state machine (design 2.24.4, B8.4): phases by HP, adds per phase and in waves,
 * the enrage timer, shouts, the HP bar for players near it, and the reward for helpers.
 * Its attacks are the monster's skill pool, whose entries name the phase they belong to;
 * telegraphs are the skills' own zones with a delay, so nothing here draws a warning.
 */
export class Bosses {
  constructor(
    private readonly ctx: ModuleContext,
    private readonly service: MobsService,
  ) {}

  /** The fight a new monster of this definition has, or null when it is no boss. */
  attach(def: MobDef, inst: MapInstance): BossRun | null {
    const boss = inst.snapshot.get(bossDefs, def.id);
    if (!boss) return null;
    return {
      def: boss,
      phase: 0,
      started: null,
      enraged: false,
      fired: new Set(),
      waveAt: Infinity,
      adds: new Set(),
      shown: new Set(),
      barAt: -Infinity,
      last: '',
    };
  }

  /** Every tick of a living boss on an awake map: begins the fight, steps phases, calls adds. */
  tick(entity: EntityId, m: Mob, now: number): void {
    const b = m.boss!;
    const health = this.service.combat()?.health(entity);
    if (!health || health.dead) return;
    const hp = (health.hp * 100) / health.max;
    if (b.started === null) {
      if (m.target === null || m.state === 'return' || m.state === 'heal') return;
      b.started = now;
      this.enter(entity, m, b, 0, now);
    }
    const phases = b.def.phases;
    // A big hit can pass several thresholds at once: each phase is entered in turn.
    while (b.phase + 1 < phases.length && hp <= phases[b.phase + 1]!.hp_below) {
      this.enter(entity, m, b, b.phase + 1, now);
      this.fireAdds(entity, m, b, hp, now);
    }
    const phase = phases[b.phase]!;
    this.fireAdds(entity, m, b, hp, now);
    if (phase.wave && now >= b.waveAt) {
      b.waveAt = now + phase.wave.every_ms;
      this.prune(b);
      const room = phase.wave.max - b.adds.size;
      if (room > 0) {
        this.call(
          entity,
          m,
          phase.wave.mob,
          Math.min(phase.wave.count, room),
          phase.wave.spread,
          now,
        );
      }
    }
    const enrage = b.def.enrage;
    if (enrage && !b.enraged && now - b.started >= enrage.after_ms) {
      b.enraged = true;
      this.shout(entity, m, enrage.shout);
      this.run(enrage.effects, entity, m);
    }
    this.bar(entity, m, b, health, now);
  }

  /** The boss gave up or its map slept: it starts over, whole, without what it gained. */
  reset(entity: EntityId, m: Mob): void {
    const b = m.boss;
    if (!b) return;
    const fought = b.started !== null || b.enraged || b.phase > 0;
    b.phase = 0;
    m.phase = 1;
    b.started = null;
    b.enraged = false;
    b.fired.clear();
    b.waveAt = Infinity;
    if (b.def.adds_vanish) this.dismiss(b);
    this.hideBar(entity, m, b);
    if (!fought) return;
    // The enrage and tint effects were statuses: they go, and the immunities stay.
    const statuses = this.service.statuses();
    if (statuses) {
      statuses.clear(entity);
      if (m.def.immunities.length > 0) statuses.setImmune(entity, m.def.immunities);
    }
  }

  /** The boss died: its adds go, the bar closes, and each player that hurt it is thanked. */
  died(entity: EntityId, m: Mob, spaceId: string, kill?: EntityKilled): void {
    const b = m.boss!;
    if (b.def.adds_vanish) this.dismiss(b);
    this.hideBar(entity, m, b);
    b.started = null;
    if (!kill || b.def.helper_effects.length === 0) return;
    const world = this.service.world();
    const space = world.instance(spaceId)?.space;
    if (!space) return;
    for (const c of kill.contributors) {
      if (c.damage <= 0) continue;
      const characterId = space.world.get(c.entity, world.characters);
      if (characterId === undefined) continue;
      void this.ctx.effects
        .run(b.def.helper_effects, {
          source: entity,
          target: c.entity,
          spaceId,
          data: { characterId, source: `boss:${m.mob}` },
        })
        .catch((err: unknown) =>
          this.ctx.log.error('a boss reward effect failed', { mob: m.mob, err: String(err) }),
        );
    }
  }

  // ---------------------------------------------------------------- phases

  /** Calls the adds of the phase it is in whose HP point it has reached, once each. */
  private fireAdds(entity: EntityId, m: Mob, b: BossRun, hp: number, now: number): void {
    b.def.phases[b.phase]!.adds.forEach((a, i) => {
      const key = `${b.phase}:${i}`;
      if (b.fired.has(key) || hp > a.hp_below) return;
      b.fired.add(key);
      this.call(entity, m, a.mob, a.count, a.spread, now);
    });
  }

  private enter(entity: EntityId, m: Mob, b: BossRun, index: number, now: number): void {
    const phase = b.def.phases[index]!;
    b.phase = index;
    m.phase = index + 1;
    // What it meant to do belonged to the phase before.
    m.intent = null;
    b.waveAt = phase.wave ? now + phase.wave.every_ms : Infinity;
    this.shout(entity, m, phase.shout);
    this.run(phase.effects, entity, m);
  }

  private run(effects: BossEffect[], entity: EntityId, m: Mob): void {
    if (effects.length === 0) return;
    const spaceId = this.service.world().spaceOf(entity)?.id;
    void this.ctx.effects
      .run(effects, { source: entity, target: entity, ...(spaceId ? { spaceId } : {}) })
      .then((r) => {
        if (r.skipped.length > 0) {
          this.ctx.log.warn('a boss effect was skipped', { mob: m.mob, skipped: r.skipped });
        }
      })
      .catch((err: unknown) =>
        this.ctx.log.error('a boss effect failed', { mob: m.mob, err: String(err) }),
      );
  }

  private call(entity: EntityId, m: Mob, mob: number, count: number, spread: number, now: number) {
    const b = m.boss!;
    const made = this.service.spawnAround(entity, mob, count, spread, { aggressive: true });
    for (const e of made) {
      b.adds.add(e);
      // They join the fight at once, against whom the boss fights.
      const add = this.service.mobOf(e);
      if (add && m.target !== null) this.service.chase(add, m.target, now);
    }
  }

  /** Forgets adds that are dead or gone. */
  private prune(b: BossRun): void {
    for (const e of b.adds) {
      const a = this.service.mobOf(e);
      if (!a || a.deadAt !== null) b.adds.delete(e);
    }
  }

  private dismiss(b: BossRun): void {
    for (const e of b.adds) this.service.despawn(e);
    b.adds.clear();
  }

  // ---------------------------------------------------------------- what players see

  private connectionsIn(spaceId: string): Connection[] {
    return this.ctx.connections.list().filter((c) => c.view?.spaceId === spaceId);
  }

  private shout(entity: EntityId, m: Mob, text: string): void {
    if (!text) return;
    const world = this.service.world();
    const space = world.spaceOf(entity);
    const at = world.position(entity);
    if (!space || !at) return;
    const range = this.service.config().bossBarRange;
    for (const c of this.connectionsIn(space.id)) {
      const p = world.position(c.view!.entity);
      if (p && Math.hypot(p.x - at.x, p.y - at.y) <= range) {
        c.send(bossShout, { entity, name: m.def.name, text });
      }
    }
  }

  /**
   * The HP bar (B8.4): to every player within `bossBarRange` while the fight is on, each
   * `bossBarMs` and only when something changed; players that walk out of range are told to
   * close it.
   */
  private bar(
    entity: EntityId,
    m: Mob,
    b: BossRun,
    health: { hp: number; max: number },
    now: number,
  ): void {
    const settings = this.service.config();
    if (now - b.barAt < settings.bossBarMs) return;
    b.barAt = now;
    const world = this.service.world();
    const space = world.spaceOf(entity);
    const at = world.position(entity);
    if (!space || !at) return;
    const enrage = b.def.enrage;
    const left =
      !enrage || b.enraged || b.started === null
        ? -1
        : Math.max(0, enrage.after_ms - (now - b.started));
    const state = {
      entity,
      name: m.def.name,
      hp: Math.max(0, Math.round(health.hp)),
      maxHp: Math.round(health.max),
      phase: b.phase + 1,
      phases: b.def.phases.length,
      // Whole seconds are enough for a clock.
      enrageMs: left < 0 ? -1 : Math.ceil(left / 1000) * 1000,
      enraged: b.enraged,
    };
    const key = JSON.stringify(state);
    const inRange = new Set<string>();
    for (const c of this.connectionsIn(space.id)) {
      const p = world.position(c.view!.entity);
      if (p && Math.hypot(p.x - at.x, p.y - at.y) <= settings.bossBarRange) inRange.add(c.id);
    }
    for (const id of [...b.shown]) {
      if (inRange.has(id)) continue;
      b.shown.delete(id);
      this.ctx.connections.get(id)?.send(bossBar, { ...state, shown: false });
    }
    for (const id of inRange) {
      if (b.shown.has(id) && b.last === key) continue;
      b.shown.add(id);
      this.ctx.connections.get(id)?.send(bossBar, { ...state, shown: true });
    }
    b.last = key;
  }

  private hideBar(entity: EntityId, m: Mob, b: BossRun): void {
    for (const id of b.shown) {
      this.ctx.connections.get(id)?.send(bossBar, {
        entity,
        name: m.def.name,
        hp: 0,
        maxHp: 0,
        phase: 0,
        phases: 0,
        enrageMs: -1,
        enraged: false,
        shown: false,
      });
    }
    b.shown.clear();
    b.last = '';
  }
}
