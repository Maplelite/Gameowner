import type { EntityId } from '@mmorpg/sdk';
import type { Mob, MobsService } from './mobs.js';

/** What a behaviour is given on each of a monster's AI ticks. */
export interface Thinking {
  entity: EntityId;
  mob: Mob;
  /** Server time of this AI tick, in milliseconds. */
  now: number;
  /** Player entities on the monster's map, for searches. */
  players: readonly EntityId[];
  ai: MobsService;
}

/**
 * A named piece of AI (design 2.24.2): it looks at the monster and acts through `ai`
 * (change state, set a target or a place to walk to), and says whether it decided. A
 * state's behaviours are tried in order until one decides.
 */
export type Behaviour = (t: Thinking) => boolean;

/** Removes what was registered; call it from the registering module's stop(). */
export type Unregister = () => void;

/**
 * AI behaviours by name (design 2.9.5: a module-registered registry). mobs registers one
 * for each built-in state; another module (guards, bosses, a third party) adds its own in
 * register or start, and a monster lists it for a state.
 */
export class Behaviours {
  private readonly entries = new Map<string, Behaviour>();

  register(name: string, behaviour: Behaviour): Unregister {
    if (this.entries.has(name)) throw new Error(`behaviour ${name} is already registered`);
    this.entries.set(name, behaviour);
    return () => {
      if (this.entries.get(name) === behaviour) this.entries.delete(name);
    };
  }

  /**
   * Puts mobs' own behaviours in, over any of the same name (the built-in states, at start
   * and after a hot reload, which keeps what other modules registered).
   */
  builtIn(entries: Record<string, Behaviour>): void {
    for (const [name, behaviour] of Object.entries(entries)) this.entries.set(name, behaviour);
  }

  find(name: string): Behaviour | undefined {
    return this.entries.get(name);
  }

  has(name: string): boolean {
    return this.entries.has(name);
  }

  names(): string[] {
    return [...this.entries.keys()];
  }
}

/** Ms a monster stands before it wanders again: a random time in this range. */
const IDLE_MS: [number, number] = [2000, 5000];
/** A wander that has not arrived after this long ends. */
const WANDER_MS = 8000;
/** Close enough to a point it walks to, in pixels. */
const ARRIVED = 4;

const idleFor = (t: Thinking) => t.now + IDLE_MS[0] + t.ai.random() * (IDLE_MS[1] - IDLE_MS[0]);

/**
 * The built-in states (design 2.24.2, 10.2): stand, wander within reach of home, chase,
 * attack, flee, walk home and heal. Each is a behaviour of the same name.
 */
export const BUILT_IN: Record<string, Behaviour> = {
  idle(t) {
    if (t.ai.engage(t)) return true;
    t.mob.goal = null;
    if (t.now >= t.mob.idleUntil && t.mob.def.wander_radius > 0) {
      const to = t.ai.wanderPoint(t.entity, t.mob);
      if (to) {
        t.ai.walk(t.mob, to);
        t.ai.enter(t.mob, 'wander', t.now);
      } else t.mob.idleUntil = idleFor(t);
    }
    return true;
  },

  wander(t) {
    if (t.ai.engage(t)) return true;
    const at = t.ai.where(t.entity);
    const goal = t.mob.goal;
    if (!at || !goal || t.ai.distance(at, goal) <= ARRIVED || t.now - t.mob.stateAt > WANDER_MS) {
      t.mob.goal = null;
      t.mob.idleUntil = idleFor(t);
      t.ai.enter(t.mob, 'idle', t.now);
    }
    return true;
  },

  chase(t) {
    const target = t.ai.fight(t);
    if (target === null) return true;
    if (t.ai.inReach(t.entity, target)) {
      t.mob.goal = null;
      t.ai.enter(t.mob, 'attack', t.now);
    } else t.ai.walk(t.mob, t.ai.where(target)!);
    return true;
  },

  attack(t) {
    const target = t.ai.fight(t);
    if (target === null) return true;
    if (!t.ai.inReach(t.entity, target)) {
      t.mob.intent = null;
      t.ai.walk(t.mob, t.ai.where(target)!);
      t.ai.enter(t.mob, 'chase', t.now);
      return true;
    }
    // A ranged monster steps back from a target that came too near (design 10.2).
    const away = t.ai.keepAway(t.entity, t.mob, target);
    if (away) t.ai.walk(t.mob, away);
    else t.mob.goal = null;
    t.mob.intent ??= t.ai.chooseAttack(t.entity, t.mob, target, t.now);
    return true;
  },

  flee(t) {
    const target = t.mob.target;
    if (t.ai.leashed(t.entity, t.mob, t.now)) {
      t.ai.goHome(t.entity, t.mob, t.now);
      return true;
    }
    if (
      target === null ||
      !t.ai.valid(t.entity, target) ||
      t.now - t.mob.stateAt >= t.ai.fleeMs()
    ) {
      t.ai.enter(t.mob, 'chase', t.now);
      return true;
    }
    const away = t.ai.awayFrom(t.entity, target, 96);
    if (away) t.ai.walk(t.mob, away);
    return true;
  },

  return(t) {
    const at = t.ai.where(t.entity);
    t.mob.target = null;
    t.ai.walk(t.mob, t.mob.home);
    if (
      !at ||
      t.ai.distance(at, t.mob.home) <= ARRIVED ||
      t.now - t.mob.stateAt >= t.ai.returnMs()
    ) {
      t.ai.putHome(t.entity, t.mob);
      t.ai.enter(t.mob, 'heal', t.now);
    }
    return true;
  },

  heal(t) {
    t.ai.restore(t.entity, t.mob);
    t.mob.idleUntil = idleFor(t);
    t.ai.enter(t.mob, 'idle', t.now);
    return true;
  },
};
