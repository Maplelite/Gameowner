import {
  type EntityDamaged,
  type EntityEvaded,
  type EntityId,
  type EntityKilled,
  type ModuleContext,
} from '@mmorpg/sdk';
import { resourceDefs, type CharactersApi, type ResourceDefRow } from '@mmorpg/module-characters';
import type { CombatApi } from '@mmorpg/module-combat';
import type { WorldApi } from '@mmorpg/module-core-world';

type Rule = ResourceDefRow['rules'][number];
type RuleEvent = Rule['on'];

/** Pixels a character may drift between two steps and still count as standing still. */
const STILL_PX = 0.5;
/** The longest span one step accounts for, in ms: a stalled server does not fill a bar at once. */
const MAX_STEP_MS = 1000;

/** What one character's bars remember between steps (memory only, lost with the character). */
interface State {
  /** The last hit given or taken, tick time. */
  fightAt: number;
  /** The last step in which the character moved. */
  movedAt: number;
  /** The last gain on each bar. */
  gainAt: Map<string, number>;
  /** When each rule last fired, by `bar:index`. */
  firedAt: Map<string, number>;
  last?: { x: number; y: number };
  /** Pixels walked since the last whole `per` of each moving rule. */
  walked: Map<string, number>;
  /** A swinging bar's place (0 to its maximum) and way (1 up, -1 down). */
  swing: Map<string, { at: number; way: 1 | -1 }>;
  stepAt: number;
}

/**
 * Class bars (B5.12): the fill rules, decay and swing of the resources that characters'
 * resource definitions give to jobs. A bar fills on a hit, a tip hit, a critical, a kill,
 * being hit, a dodge or a skill used, by distance walked, by standing still, or by a timer
 * (`rules`); it drains out of combat, while still, or when it stopped gaining (`decay`); and
 * it can swing on a timer (`swing`). Skills spend a bar as a cost (`cost.resource`, `cost.all`)
 * and read it in their damage (`damage.bar`) and in conditions (`characters.resource`).
 * characters keeps the values and the HUD; this runs the rules on tick time.
 */
export class ClassBars {
  private readonly states = new Map<number, State>();
  private cache: { version: number; defs: ResourceDefRow[] } | undefined;

  constructor(
    private readonly ctx: ModuleContext,
    /** The characters in the world. */
    private readonly inWorld: () => number[],
    private readonly now: () => number,
  ) {}

  private characters(): CharactersApi {
    return this.ctx.modules.api<CharactersApi>('characters')!;
  }

  private combat(): CombatApi {
    return this.ctx.modules.api<CombatApi>('combat')!;
  }

  private world(): WorldApi {
    return this.ctx.modules.api<WorldApi>('core-world')!;
  }

  /** The resource definitions with rules, decay or a swing, read again when the content changes. */
  private active(): ResourceDefRow[] {
    const version = this.ctx.content.activeVersion;
    if (this.cache?.version !== version) {
      const defs = [...this.ctx.content.snapshot().all(resourceDefs).values()].filter(
        (d) =>
          d.rules.length > 0 ||
          d.decay.per_second > 0 ||
          d.decay.all ||
          d.swing.period_ms > 0 ||
          d.start === 'empty',
      );
      this.cache = { version, defs };
    }
    return this.cache.defs;
  }

  private state(characterId: number): State {
    let s = this.states.get(characterId);
    if (!s) {
      const now = this.now();
      this.states.set(
        characterId,
        (s = {
          fightAt: -Infinity,
          movedAt: now,
          gainAt: new Map(),
          firedAt: new Map(),
          walked: new Map(),
          swing: new Map(),
          stepAt: now,
        }),
      );
    }
    return s;
  }

  private characterOf(entity: EntityId | null): number | undefined {
    if (entity === null) return undefined;
    const world = this.world();
    return world.spaceOf(entity)?.world.get(entity, world.characters);
  }

  /** The bars a character has that have rules or decay (a character with none costs nothing). */
  private barsOf(characterId: number): ResourceDefRow[] {
    const defs = this.active();
    if (defs.length === 0) return [];
    const stats = this.characters().stats;
    return defs.filter((d) => stats.has(characterId, d.key));
  }

  /** Adds to a bar (negative takes away), within 0 and its maximum; the new value. */
  add(characterId: number, key: string, amount: number): number {
    const stats = this.characters().stats;
    if (!stats.has(characterId, key)) return 0;
    const { value } = stats.resource(characterId, key);
    const next = stats.set(characterId, key, value + amount);
    if (next > value) this.state(characterId).gainAt.set(key, this.now());
    return next;
  }

  /** Turns a swinging bar round (a skill's effect). False when the character has no such bar. */
  flip(characterId: number, key: string): boolean {
    const stats = this.characters().stats;
    if (!stats.has(characterId, key)) return false;
    const s = this.state(characterId);
    const { value } = stats.resource(characterId, key);
    const swing = s.swing.get(key) ?? { at: value, way: 1 as const };
    swing.way = swing.way === 1 ? -1 : 1;
    s.swing.set(key, swing);
    return true;
  }

  /** Runs the rules of one event for a character; `skill` narrows a `skill` rule. */
  private fire(characterId: number, on: RuleEvent, skill?: number): void {
    const bars = this.barsOf(characterId);
    if (bars.length === 0) return;
    const s = this.state(characterId);
    const now = this.now();
    for (const def of bars) {
      for (const [i, rule] of def.rules.entries()) {
        if (rule.on !== on) continue;
        if (on === 'skill' && rule.skills.length > 0 && !rule.skills.includes(skill ?? 0)) continue;
        const id = `${def.key}:${i}`;
        if (rule.cooldown_ms > 0 && now - (s.firedAt.get(id) ?? -Infinity) < rule.cooldown_ms) {
          continue;
        }
        s.firedAt.set(id, now);
        this.add(characterId, def.key, rule.amount);
      }
    }
  }

  /** A hit that damaged someone: the attacker's hit rules, the target's hurt rules. */
  onDamaged(e: EntityDamaged): void {
    if (!e.hit || e.source === null || e.source === e.target) return;
    const now = this.now();
    const by = this.characterOf(e.source);
    if (by !== undefined && !e.triggered) {
      this.state(by).fightAt = now;
      this.fire(by, 'hit');
      if (e.tip) this.fire(by, 'tip_hit');
      if (e.critical) this.fire(by, 'crit');
    }
    const to = this.characterOf(e.target);
    if (to !== undefined) {
      this.state(to).fightAt = now;
      if (!e.triggered) this.fire(to, 'hurt');
    }
  }

  /** A hit on a character missed it: its dodge rules. Both sides are in a fight. */
  onEvaded(e: EntityEvaded): void {
    const now = this.now();
    const by = this.characterOf(e.source);
    if (by !== undefined) this.state(by).fightAt = now;
    const to = this.characterOf(e.target);
    if (to === undefined) return;
    this.state(to).fightAt = now;
    if (e.outcome === 'dodged' && !e.triggered) this.fire(to, 'dodge');
  }

  /** The killer's kill rules; a character that died starts its empty bars again. */
  onKilled(e: EntityKilled): void {
    const killer = this.characterOf(e.killer);
    if (killer !== undefined && e.killer !== e.target) this.fire(killer, 'kill');
    const died = e.characterId;
    if (died === undefined) return;
    const stats = this.characters().stats;
    for (const def of this.active()) {
      if (def.start === 'empty' && stats.has(died, def.key)) stats.set(died, def.key, 0);
    }
    this.states.delete(died);
  }

  /** A character started a skill: its skill rules. */
  onSkill(entity: EntityId, skillId: number): void {
    const id = this.characterOf(entity);
    if (id !== undefined) this.fire(id, 'skill', skillId);
  }

  /** The character left the world: what its bars remember goes. */
  forget(characterId: number): void {
    this.states.delete(characterId);
  }

  /**
   * One step on tick time: the bars that fill by walking, standing still or a timer, swing,
   * and decay. Characters with no such bar cost a lookup.
   */
  step(time: number): void {
    if (this.active().length === 0) return;
    for (const characterId of this.inWorld()) this.stepOne(characterId, time);
  }

  private stepOne(characterId: number, time: number): void {
    const bars = this.barsOf(characterId);
    if (bars.length === 0) return;
    const s = this.state(characterId);
    const dt = Math.min(MAX_STEP_MS, Math.max(0, time - s.stepAt));
    s.stepAt = time;
    const entity = this.combat().entityOf(characterId);
    const at = entity === undefined ? undefined : this.world().position(entity);
    // Walking: the distance since the last step. A first sight, or a map change, walks nothing.
    let walked = 0;
    if (at) {
      if (s.last) walked = Math.hypot(at.x - s.last.x, at.y - s.last.y);
      s.last = { x: at.x, y: at.y };
    } else delete s.last;
    const still = walked <= STILL_PX;
    if (!still) s.movedAt = time;
    if (dt === 0) return;
    for (const def of bars) {
      for (const [i, rule] of def.rules.entries()) {
        const id = `${def.key}:${i}`;
        if (rule.on === 'moved' && !still) {
          let acc = (s.walked.get(id) ?? 0) + walked;
          while (acc >= rule.per) {
            acc -= rule.per;
            this.add(characterId, def.key, rule.amount);
          }
          s.walked.set(id, acc);
        } else if (rule.on === 'still' && still) {
          this.add(characterId, def.key, (rule.amount * dt) / 1000);
        } else if (rule.on === 'timer') {
          this.add(characterId, def.key, (rule.amount * dt) / 1000);
        }
      }
      if (def.swing.period_ms > 0) this.swing(characterId, def, s, dt);
      else this.decay(characterId, def, s, time, dt, still);
    }
  }

  /** A bar that swings: empty to full and back in its period, a skill may flip it. */
  private swing(characterId: number, def: ResourceDefRow, s: State, dt: number): void {
    const stats = this.characters().stats;
    const { value, max } = stats.resource(characterId, def.key);
    let sw = s.swing.get(def.key);
    // The swing owns the value: it starts where the bar stands, and follows it if the bar
    // was moved by someone else (a spend).
    if (!sw || Math.round(sw.at) !== Math.round(value)) sw = { at: value, way: sw?.way ?? 1 };
    let at = sw.at + (sw.way * max * dt) / (def.swing.period_ms / 2);
    let way = sw.way;
    if (at >= max) {
      at = max;
      way = -1;
    } else if (at <= 0) {
      at = 0;
      way = 1;
    }
    s.swing.set(def.key, { at, way });
    if (Math.round(at) !== Math.round(value)) stats.set(characterId, def.key, at);
  }

  /** Drains a bar once it has been quiet for `after_ms` (out of combat, still, or not gaining). */
  private decay(
    characterId: number,
    def: ResourceDefRow,
    s: State,
    time: number,
    dt: number,
    still: boolean,
  ): void {
    const d = def.decay;
    if (d.per_second <= 0 && !d.all) return;
    if (d.when === 'still' && !still) return;
    const since =
      d.when === 'out_of_combat'
        ? s.fightAt
        : d.when === 'still'
          ? s.movedAt
          : (s.gainAt.get(def.key) ?? -Infinity);
    // Never fought (or never gained) is quiet since long ago.
    if (time - since < d.after_ms) return;
    const stats = this.characters().stats;
    const { value } = stats.resource(characterId, def.key);
    if (value <= 0) return;
    stats.set(characterId, def.key, d.all ? 0 : value - (d.per_second * dt) / 1000);
  }
}
