import {
  standardEvents,
  type CompiledExpression,
  type DamageKind,
  type EffectEntry,
  type EntityId,
  type ExprEnv,
  type MapGrid,
  type ModuleContext,
  type StatBonus,
  z,
} from '@mmorpg/sdk';
import {
  resourceDefs,
  type Actor,
  type CharactersApi,
  type LifeProvider,
  type RevivePlace,
} from '@mmorpg/module-characters';
import type { ClassesApi } from '@mmorpg/module-classes';
import type { WorldApi } from '@mmorpg/module-core-world';
import type { MovementApi } from '@mmorpg/module-movement';
import {
  ATTACK_TIME_CONTEXT,
  BARE_HANDS,
  DAMAGE_CONTEXT,
  elements,
  HIT_CONTEXT,
  POWER_CONTEXT,
  MITIGATION_CONTEXT,
  weaponTypes,
  type WeaponType,
} from './content.js';
import { Aims, type AimRequest } from './aims.js';
import {
  diedMessage,
  healedMessage,
  healthMessage,
  hitMessage,
  reactionMessage,
  revivedMessage,
} from './messages.js';
import { Missiles } from './missiles.js';
import { angleFrom, facingAngle, overlaps, reach, type HitShape, type Point } from './shapes.js';
import { MAX_KNOCKBACK, type CombatSettings } from './settings.js';
import { swingMessage } from './messages.js';

/**
 * What to hit and how hard (design 2.10.2): skills build these for each active frame and
 * combat builds its own for basic attacks. combat never knows what a skill is.
 */
export interface AttackSpec {
  /** `basic` or the skill's id, for logs and events. */
  source: string;
  shape: HitShape;
  /** Defaults to the attacker's position and facing (radians). */
  origin?: Point;
  facing?: number;
  /**
   * An instant hit in the shape (default), a projectile that flies and hits what it
   * touches, or a ground zone: the shape, telegraphed, hitting after a delay (design 9.5).
   */
  spawn?: 'instant' | 'projectile' | 'zone';
  projectile?: ProjectileSpec;
  zone?: ZoneSpec;
  /**
   * Hit rules for projectiles and zones (design 9.5): a target is hit again only after
   * `repeatMs` (projectiles: never, by default; zones: every tick), at most `hitLimit` times.
   */
  repeatMs?: number;
  hitLimit?: number;
  /**
   * Percent of the weapon's rolled damage: 100 for a basic attack. 0 deals no damage: on
   * friends it only runs the effects; on enemies it still rolls to hit and adds threat.
   */
  damagePercent?: number;
  /** Hits per target. */
  hits?: number;
  /** An element key (`combat.element`): the target's resistance to it applies. */
  element?: string;
  /**
   * Percent of the target's defense this attack ignores (design 9.4 defense pierce), on
   * top of the attacker's ignore-defense stat: 30 and 50 leave 0.7 * 0.5 of the defense.
   */
  ignoreDefense?: number;
  maxTargets?: number;
  /** Percent less damage for each target after the nearest. */
  falloff?: number;
  /** Effects resolved on each target hit, through the effect registry. */
  effects?: EffectEntry[];
  /**
   * Pixels each target it damages is pushed away (B5.1c): the `knockback` setting unless
   * said otherwise; 0 for none, 512 at most. A `combat.knockback` effect in `effects` gives
   * the distance instead.
   */
  knockback?: number;
  /** Attack costs such as ammo (design 2.16), checked and spent before anything is hit. */
  costs?: EffectEntry[];
  /** Stat modifiers for this one attack (from costs, such as better arrows, or the skill). */
  bonuses?: StatBonus[];
  /** Physical or magic; defaults to the attacker's weapon type. */
  kind?: 'physical' | 'magic';
  /** How far back to look for targets (lag compensation), capped by movement's history. */
  rewindMs?: number;
  /** Whom it may hit, by `relations.get`: enemies unless said otherwise. */
  targets?: 'enemy' | 'friendly' | 'any';
  /**
   * The chosen target (targeting, B5.5): when the shape holds it, it is hit first, before
   * nearer ones, and a chain starts from it. Who may be hit is unchanged.
   */
  focus?: EntityId;
  /**
   * A chain (design 9.1, B5.4c; instant attacks only): after the nearest target is hit, the
   * attack jumps up to `jumps` times, each time to the nearest enemy within `range` pixels
   * of the one before that it has not hit yet, each jump `falloff` percent weaker than the
   * first hit per jump made.
   */
  chain?: { jumps: number; range: number; falloff?: number };
  /** The angle in radians its hits push along (a dash's way); away from the attacker by default. */
  pushAngle?: number;
  /**
   * What the strike's effects learn about where they came from (B5.13): skills puts the
   * `skill` and `skillLevel`, and the stats its heals and ticks grow with (`healStat`,
   * `tickStat`). Joins the effect data.
   */
  data?: Record<string, unknown>;
  /**
   * Made by a trigger (a proc or a counter, B5.4c): its hits and evasions say so in
   * `entity.damaged` and `entity.evaded`, so they set off no other trigger.
   */
  triggered?: boolean;
  /**
   * A tip ring (B5.11): a target whose centre is `from` pixels or more from the attacker
   * when it is hit takes `percent` more damage, and the hit is told as a tip hit
   * (`entity.damaged.tip`). Closer targets take the normal damage.
   */
  tip?: { from: number; percent: number };
}

/** One hit's outcome (owner: normal, critical or miss, plus block). `amount` is HP taken. */
export interface Hit {
  target: EntityId;
  amount: number;
  critical: boolean;
  missed: boolean;
  /** Blocked: it landed but did nothing (no damage, no effects). */
  blocked: boolean;
  killed: boolean;
  /** Set when the target was blinking (B5.1c): the hit did nothing at all. */
  invincible?: true;
}

export type AttackRefusal =
  | 'not_a_combatant'
  | 'dead'
  | 'not_on_map'
  | 'cooldown'
  | 'cost'
  | 'blocked'
  /** Targeting requires a target (B5.5b): nobody in reach, or the chosen one too far. */
  | 'no_target'
  | 'too_far';

export type AttackResult =
  | { ok: true; hits: Hit[]; /** Ids of the projectiles or the zone it made. */ spawned?: number[] }
  | { ok: false; reason: AttackRefusal; detail?: string };

/** A projectile (design 9.5): it flies from the origin along the facing. */
export interface ProjectileSpec {
  /** Pixels per second. */
  speed: number;
  /** Pixels it flies before it ends. */
  range: number;
  /** Milliseconds before it ends, whatever the range. */
  lifetimeMs?: number;
  /** Its radius in pixels (4). */
  radius?: number;
  /** Targets it passes through after the first; 0 stops at the first. */
  pierce?: number;
  /** Times it bounces off walls when `wall` is bounce. */
  bounces?: number;
  /** Turning towards the nearest target in `homingRange`, in degrees a second; 0 flies straight. */
  homing?: number;
  homingRange?: number;
  /** Starts this far ahead of the origin, in pixels. */
  offset?: number;
  /** How many fly at once, fanned evenly across `spread` degrees. */
  count?: number;
  spread?: number;
  /** At a wall: stop (default), bounce or pass through. The map's edge always stops it. */
  wall?: 'stop' | 'bounce' | 'pass';
  /** When it ends: a blast that hits everything in `radius` at `damagePercent`. */
  explosion?: { radius: number; damagePercent: number };
}

/** A ground zone (design 9.5): telegraphed, then it hits what is in its shape on a timer. */
export interface ZoneSpec {
  /** Milliseconds from the telegraph to the first hit. */
  delayMs?: number;
  /** How long it keeps hitting after the first; 0 hits once. */
  durationMs?: number;
  /** Milliseconds between hits while it lasts. */
  tickMs?: number;
  /** Placed this far ahead of the origin along the facing, in pixels. */
  offset?: number;
}

/** What a hit carries, fixed when the attack is made: projectiles and zones hit later. */
export interface Strike {
  attacker: EntityId;
  spaceId: string;
  source: string;
  weapon: WeaponType;
  kind: 'physical' | 'magic';
  percent: number;
  bonuses: StatBonus[];
  element?: string;
  ignoreDefense?: number;
  effects: EffectEntry[];
  /** Pixels a damaging hit pushes; the `knockback` setting when absent. */
  knockback?: number;
  /** The angle its hits push along; away from the attacker when absent. */
  pushAngle?: number;
  /** What the effects learn about their source (the spec's `data`). */
  data?: Record<string, unknown>;
  /** Made by a trigger: its hits set off no other trigger (B5.4c). */
  triggered?: boolean;
  /** A tip ring (B5.11): a target `from` pixels or more away takes `percent` more damage. */
  tip?: { from: number; percent: number };
  targets: 'enemy' | 'friendly' | 'any';
}

/** How one hit of a strike is made: projectiles, zones and explosions say where it came from. */
export interface StrikeOptions {
  /** Damage scale for targets after the nearest (falloff). */
  scale?: number;
  /** Percent of the weapon's damage; the strike's own by default (explosions set theirs). */
  percent?: number;
  /**
   * The angle a push sends the target along, in radians: a projectile's flight, away from
   * a zone or a blast. Away from the attacker by default.
   */
  angle?: number;
}

/** Where a push left its target (B5.1c); `resisted` when its knockback resistance held. */
export interface Knocked {
  x: number;
  y: number;
  resisted: boolean;
}

/** A target found in a shape. */
export interface Found {
  entity: EntityId;
  at: Point;
  radius: number;
  distance: number;
}

/** A heal spread over time: its whole amount in `parts`, one every SPREAD_MS. */
interface Spread {
  amount: number;
  parts: number;
  given: number;
  nextAt: number;
  source: EntityId | null;
}

/** The time between the parts of a spread heal. */
const SPREAD_MS = 1000;

/** An entity that is not a player: monsters (mobs, B5.6), NPCs, training dummies. */
export interface CombatantOptions {
  kind: 'monster' | 'npc';
  maxHp: number;
  level?: number;
  /** Stats the formulas read, by key (`d.stat(defense)`); a missing stat reads 0. */
  stats?: Record<string, number>;
  /** The weapon type it attacks with; bare hands by default. */
  weapon?: string;
  mobId?: number;
  /** Size for hit tests, in pixels. */
  radius?: number;
  /** A boss (mobs' flag): attackers' boss damage stat adds to their damage on it. */
  boss?: boolean;
  /**
   * Resistance by element key, or `physical` or `magic` for every hit of that kind, in
   * percent: 100 immune, 50 half damage, -50 weak (one and a half). Added to the element's
   * resist stat. Mobs (B5.6) fill it from their resistance table.
   */
  resistances?: Record<string, number>;
  /**
   * The one it acts for (a summon, B5.8): relations are decided for the owner, so it fights
   * the owner's enemies, spares the owner's friends, and pvp and faction rules see the owner.
   */
  owner?: Actor;
  /**
   * Nothing hurts or moves it, hit or not (a summon with no HP, design 9.7); it can still be
   * removed. Enemies may still attack it.
   */
  invulnerable?: boolean;
}

/** What `damage` is told about the damage it takes. */
export interface DamageOptions {
  source?: EntityId | null;
  kind?: DamageKind;
  critical?: boolean;
  element?: string;
}

/** What a client is told about one hit (`combat.hit`). */
interface Shown {
  amount?: number;
  critical?: boolean;
  missed?: boolean;
  blocked?: boolean;
  reflected?: boolean;
  absorbed?: number;
  /** A hit (or a miss or block of one); false for damage that is not a hit. */
  hit?: boolean;
}

interface Combatant {
  entity: EntityId;
  kind: Actor['kind'];
  characterId?: number;
  options?: CombatantOptions;
  hp: number;
  shield: number;
  dead: boolean;
  /** Server time of the last hit given or taken: the in-combat condition. */
  fightAt: number;
  /** The last basic attack: when, and the attack time it was made with. */
  swing: Swing;
  /** Damage taken from each attacker in this life: loot ownership and EXP shares. */
  damageBy: Map<EntityId, number>;
  /** Who it is angry at, for monster AI (B5.6). */
  threat: Map<EntityId, number>;
  /** Server time a flinch ends (B5.1c): input held, monster AI waits. */
  flinchUntil: number;
  /** Server time the invincible blink ends (B5.1c): hits do nothing before it. */
  blinkUntil: number;
  /** Pushes it took that its resistance did not stop, and the large ones (B5.1c). */
  pushes: number;
  largePushes: number;
}

/**
 * The hits of one attack on one target (B5.1c): they land together, so the blink the
 * first starts does not stop the rest, and only the first that does damage reacts. An
 * instant attack's `hits` share one; Missiles shares one between the projectiles of a fan
 * and their blasts.
 */
export interface Volley {
  landed: boolean;
}

/** The effect that pushes: in a strike's effects it sets how far the hit pushes. */
const KNOCKBACK_EFFECT = 'combat.knockback';
/** The effect that pulls (B5.4c): in a strike's effects the hit pulls instead of pushing. */
const PULL_EFFECT = 'combat.pull';
/** The effects a hit that does damage runs as its reaction, not as an effect. */
const MOVES = new Set([KNOCKBACK_EFFECT, PULL_EFFECT]);
/** The condition naming status-effects' special states (B5.4c); absent without that module. */
const STATE = 'status-effects.state';

/** The `combat.knockback` and `combat.pull` effects' parameters. */
export const knockbackParams = z.object({
  distance: z.number().positive().max(MAX_KNOCKBACK),
});

/** The distance of the first effect of a type (a push or a pull) in a strike's effects. */
function effectDistance(effects: EffectEntry[], type: string): number | undefined {
  for (const e of effects) {
    if (e.type !== type) continue;
    const p = knockbackParams.safeParse(e.params ?? {});
    if (p.success) return p.data.distance;
  }
  return undefined;
}

/** Where a dash or a teleport took an entity (B5.4c). */
export interface Moved {
  from: Point;
  to: Point;
  /** Pixels between them. */
  moved: number;
}

/** A basic attack's time and the attack time it was made with, in milliseconds. */
interface Swing {
  at: number;
  ms: number;
  /** A swing the server made for the player (targeting's keep-hitting, B5.5). */
  server?: boolean;
}

const NO_SWING: Swing = { at: -Infinity, ms: 0 };

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

/** Bare hands when no weapon type is published at all: one point of damage. */
const FALLBACK = weaponTypes.schema.parse({ key: BARE_HANDS, hands: 0, damage_max: '1' });
const DEFAULT_RADIUS = 8;
/** Extra distance searched around a shape, for target sizes. */
const SEARCH_MARGIN = 64;

/**
 * Hits, damage and HP (design 2.10): finds who an attack hits with lag compensation, rolls
 * damage with each weapon type's formula, crits, accuracy and defense, and is the only
 * code that changes HP. Players' HP is saved through characters (Review D13).
 */
export class CombatService {
  private readonly combatants = new Map<EntityId, Combatant>();
  private readonly players = new Map<number, EntityId>();
  /** Heals spread over time (B6.3: food and over-time potions), per target. */
  private readonly healing = new Map<EntityId, Spread[]>();
  /** The last swing of characters that left, so leaving and coming back skips no cooldown. */
  private readonly leftCooldowns = new Map<number, Swing>();
  private readonly formulas = new Map<string, CompiledExpression>();
  private tick = { tick: 0, ms: 50 };
  /** Projectiles and ground zones in flight (B5.2). */
  readonly missiles: Missiles;
  /** Where attacks and skills aim: targeting registers here (B5.5, Review D37). */
  readonly aims = new Aims();
  /** Reads the settings again now; they also reload every minute. */
  reloadSettings: () => Promise<void> = async () => {};

  constructor(
    private readonly ctx: ModuleContext,
    private readonly settings: () => CombatSettings,
    private readonly random: () => number = Math.random,
    // Read at each call, so a test can move the clock.
    private readonly now: () => number = () => Date.now(),
  ) {
    this.missiles = new Missiles(ctx, this);
  }

  private characters(): CharactersApi {
    return this.ctx.modules.api<CharactersApi>('characters')!;
  }

  private world(): WorldApi {
    return this.ctx.modules.api<WorldApi>('core-world')!;
  }

  private movement(): MovementApi {
    return this.ctx.modules.api<MovementApi>('movement')!;
  }

  /** The tick being simulated, for turning a client's tick into a rewind time. */
  setTick(tick: number, dtSeconds: number): void {
    this.tick = { tick, ms: dtSeconds * 1000 };
  }

  /**
   * Milliseconds between the tick a client was showing and now, at most `maxRewindMs`
   * (design 2.6: up to 200 ms of lag compensation). A client cannot ask for more: an old
   * tick would otherwise widen the target search without bound (B3.1b).
   */
  rewindFor(clientTick: number): number {
    if (clientTick <= 0 || clientTick > this.tick.tick) return 0;
    return Math.min((this.tick.tick - clientTick) * this.tick.ms, this.settings().maxRewindMs);
  }

  // ---------------------------------------------------------------- combatants

  /**
   * A player entered a map: its HP comes from characters, full when it was never saved. One
   * saved with no HP (it left while dead) comes back dead, and characters wakes it up in
   * town at once (B5.9).
   */
  addPlayer(entity: EntityId, characterId: number): void {
    let hp: number;
    try {
      hp = Math.max(0, this.characters().stats.resource(characterId, 'hp').value);
    } catch {
      // No `hp` resource is defined: the player cannot be hurt.
      return;
    }
    const swing = this.leftCooldowns.get(characterId) ?? NO_SWING;
    this.leftCooldowns.delete(characterId);
    const dead = !(hp > 0);
    this.combatants.set(entity, this.fresh(entity, 'player', hp, { characterId, swing, dead }));
    this.players.set(characterId, entity);
  }

  /** Makes a monster, NPC or training dummy damageable. */
  add(entity: EntityId, options: CombatantOptions): void {
    this.combatants.set(entity, this.fresh(entity, options.kind, options.maxHp, { options }));
  }

  private fresh(
    entity: EntityId,
    kind: Actor['kind'],
    hp: number,
    extra: Partial<Combatant>,
  ): Combatant {
    return {
      entity,
      kind,
      hp,
      shield: 0,
      dead: false,
      fightAt: -Infinity,
      swing: NO_SWING,
      damageBy: new Map(),
      threat: new Map(),
      flinchUntil: -Infinity,
      blinkUntil: -Infinity,
      pushes: 0,
      largePushes: 0,
      ...extra,
    };
  }

  /** Forgets an entity (logout, a despawned monster); it leaves every threat table. */
  remove(entity: EntityId): void {
    const c = this.combatants.get(entity);
    if (!c) return;
    this.combatants.delete(entity);
    this.healing.delete(entity);
    if (c.characterId !== undefined) this.players.delete(c.characterId);
    for (const other of this.combatants.values()) {
      other.threat.delete(entity);
      other.damageBy.delete(entity);
    }
  }

  /**
   * Gives what `from` did to every other combatant (its damage shares, for loot and EXP) to
   * `to`: a summon that ends hands its shares to its owner (B5.8), so a kill made after it
   * is gone still credits the owner. Nothing happens when `to` is not a combatant.
   */
  handOver(from: EntityId, to: EntityId): void {
    if (from === to || !this.combatants.has(to)) return;
    for (const other of this.combatants.values()) {
      const done = other.damageBy.get(from);
      if (done === undefined) continue;
      other.damageBy.delete(from);
      if (other.entity !== to) other.damageBy.set(to, (other.damageBy.get(to) ?? 0) + done);
    }
  }

  removePlayer(characterId: number): void {
    const entity = this.players.get(characterId);
    if (entity === undefined) return;
    const now = this.now();
    for (const [id, s] of this.leftCooldowns) if (s.at + s.ms <= now) this.leftCooldowns.delete(id);
    const swing = this.combatants.get(entity)?.swing;
    if (swing && Number.isFinite(swing.at)) {
      // The slower of the time fixed at the swing and the attack time now: a buff that ends
      // while the character is away leaves it no shorter wait.
      const ms = Math.max(swing.ms, this.attackTime(entity));
      if (swing.at + ms > now) this.leftCooldowns.set(characterId, { at: swing.at, ms });
    }
    this.remove(entity);
  }

  entityOf(characterId: number): EntityId | undefined {
    return this.players.get(characterId);
  }

  /** HP, maximum, shield and whether it is dead; undefined for an entity combat does not know. */
  health(entity: EntityId): { hp: number; max: number; shield: number; dead: boolean } | undefined {
    const c = this.combatants.get(entity);
    if (!c) return undefined;
    const max = this.maxHp(c);
    c.hp = Math.min(c.hp, max);
    return { hp: c.hp, max, shield: c.shield, dead: c.dead };
  }

  /** Whether it is dead (and not yet woken or revived). */
  isDead(entity: EntityId): boolean {
    return this.combatants.get(entity)?.dead ?? false;
  }

  private maxHp(c: Combatant): number {
    if (c.characterId === undefined) return c.options!.maxHp;
    try {
      return this.characters().stats.resource(c.characterId, 'hp').max;
    } catch {
      return c.hp;
    }
  }

  private level(c: Combatant): number {
    if (c.characterId === undefined) return c.options?.level ?? 1;
    return this.characters().stats.ifLoaded(c.characterId)?.block.getLevel() ?? 1;
  }

  /** A stat of either side, with this attack's bonuses; `primary` and `secondary` (D16). */
  private stat(
    c: Combatant,
    key: string,
    bonuses: readonly StatBonus[] = [],
    weapon?: WeaponType,
  ): number {
    const resolved = this.alias(c, key, weapon);
    let v = 0;
    if (c.characterId === undefined) v = c.options?.stats?.[resolved] ?? 0;
    else {
      try {
        v = this.characters().stats.value(c.characterId, resolved);
      } catch {
        v = 0;
      }
    }
    let flat = 0;
    let percent = 0;
    let multiplier = 1;
    for (const b of bonuses) {
      if (b.stat !== resolved && b.stat !== key) continue;
      if (b.stage === 'flat') flat += b.value;
      else if (b.stage === 'percent') percent += b.value;
      else multiplier *= b.value;
    }
    return (v + flat) * (1 + percent / 100) * multiplier;
  }

  /**
   * `primary` and `secondary` name the stats of the weapon type given (a weapon's damage
   * formula passes the one in hand, B5.1e), else those of the character's job (its own, then the jobs it branches from), else nothing (0). A
   * monster or summon that carries the word among its own stats reads that.
   */
  private alias(c: Combatant, key: string, weapon?: WeaponType): string {
    if (key !== 'primary' && key !== 'secondary') return key;
    if (c.characterId === undefined && c.options?.stats?.[key] !== undefined) return key;
    const named = key === 'primary' ? weapon?.primary_stat : weapon?.secondary_stat;
    if (named) return named;
    if (c.characterId === undefined) return key;
    const jobId = this.characters().stats.ifLoaded(c.characterId)?.jobId;
    const classes = this.ctx.modules.api<ClassesApi>('classes');
    for (const id of jobId === undefined ? [] : (classes?.service.lineageIds(jobId) ?? [])) {
      const job = classes?.service.job(id);
      const stat = key === 'primary' ? job?.primary_stat : job?.secondary_stat;
      if (stat) return stat;
    }
    return key;
  }

  private actor(c: Combatant): Actor {
    if (c.characterId !== undefined) return { kind: 'player', id: c.characterId };
    const owner = c.options?.owner;
    return owner ? { kind: c.kind, id: c.entity, owner } : { kind: c.kind, id: c.entity };
  }

  /**
   * Who an entity is for `relations.get` (a player by its character, a monster or an NPC by
   * its entity, with its owner for a summon); undefined for an entity combat does not know.
   */
  actorOf(entity: EntityId): Actor | undefined {
    const c = this.combatants.get(entity);
    return c ? this.actor(c) : undefined;
  }

  /**
   * A stat of any combatant: a player's from characters, a monster's from its options
   * (status-effects reads crowd control resistance this way, B5.6); 0 for an unknown one.
   */
  statOf(entity: EntityId, key: string): number {
    const c = this.combatants.get(entity);
    return c ? this.stat(c, key) : 0;
  }

  /** An entity's level: a player's from characters, a monster's from its options. */
  levelOf(entity: EntityId): number {
    const c = this.combatants.get(entity);
    return c ? this.level(c) : 1;
  }

  /** The weapon type a combatant attacks with: its equipped one, else bare hands. */
  weaponOf(entity: EntityId): WeaponType {
    const c = this.combatants.get(entity);
    const key =
      c?.characterId !== undefined
        ? this.characters().equipment.weapon(c.characterId)
        : c?.options?.weapon;
    const snapshot = this.ctx.content.snapshot();
    return (
      (key ? snapshot.get(weaponTypes, key) : undefined) ??
      snapshot.get(weaponTypes, BARE_HANDS) ??
      FALLBACK
    );
  }

  // ---------------------------------------------------------------- attacks

  /**
   * A basic attack with the held weapon type (design 2.10.2 point 6): its reach, shape,
   * speed and damage formula, one ammo when the type names one and a handler exists.
   * `server` marks a swing the server makes for a player (targeting, B5.5). `focus` is a
   * target the attacker chose itself (a monster's, mobs B5.6): it is hit first when in reach.
   */
  basicAttack(
    attacker: EntityId,
    options: { facing?: number; rewindMs?: number; server?: boolean; focus?: EntityId } = {},
  ): AttackResult {
    const a = this.combatants.get(attacker);
    if (!a) return { ok: false, reason: 'not_a_combatant' };
    // The dead swing nothing, and a swing refused for it costs no turn.
    if (a.dead) return { ok: false, reason: 'dead' };
    const now = this.now();
    if (this.cooling(a, now)) return { ok: false, reason: 'cooldown' };
    // A stun or the like (status-effects); without that module nothing blocks.
    if (
      this.ctx.conditions.has('status-effects.blocked') &&
      this.ctx.conditions.evaluate(
        { condition: 'status-effects.blocked', params: { action: 'attack' } },
        attacker,
      )
    ) {
      return { ok: false, reason: 'blocked' };
    }
    const weapon = this.weaponOf(attacker);
    const range = this.basicReach(attacker);
    const shape: HitShape =
      weapon.shape === 'arc'
        ? { kind: 'arc', radius: range, angle: weapon.width }
        : weapon.shape === 'circle'
          ? { kind: 'circle', radius: range }
          : { kind: weapon.shape, length: range, width: weapon.width };
    const costs =
      weapon.ammo && this.ctx.effects.hasCost('ammo')
        ? [{ type: 'ammo', params: { ammo: weapon.ammo, amount: 1 } }]
        : [];
    // The chosen target, or one picked for it (targeting, B5.5): the swing turns to it.
    // Without targeting, or with nobody in reach, it goes along the facing (design 8.3).
    const rewindMs = options.rewindMs ?? 0;
    const request: AimRequest | undefined =
      options.focus === undefined && this.aims.active
        ? {
            filter: 'enemy',
            range,
            rewindMs,
            ...(options.facing === undefined ? {} : { facing: options.facing }),
          }
        : undefined;
    const aim = request ? this.aims.resolve(attacker, request) : undefined;
    // Nobody to swing at, and the game wants a target (targeting's requireTarget, B5.5b):
    // refused before ammo, cooldown and the swing, so it costs nothing.
    const missing = request && !aim ? this.aims.missing(attacker, request) : undefined;
    if (missing) return { ok: false, reason: missing };
    const at = aim ? this.world().position(attacker) : undefined;
    const facing =
      aim && at ? angleFrom(at, aim.at, options.facing ?? this.facing(attacker)) : options.facing;
    const result = this.attack(attacker, {
      source: 'basic',
      shape,
      ...(facing === undefined ? {} : { facing }),
      ...(aim ? { focus: aim.entity } : {}),
      ...(options.focus === undefined ? {} : { focus: options.focus }),
      rewindMs,
      maxTargets: weapon.max_targets,
      damagePercent: 100,
      costs,
    });
    // Everyone on the map sees the swing (B5.9b), the attacker's own client too.
    if (result.ok) this.announceSwing(attacker, facing ?? this.facing(attacker), weapon.animation);
    if (result.ok || result.reason !== 'cost') {
      a.swing = {
        at: now,
        ms: this.attackTime(attacker),
        ...(options.server ? { server: true } : {}),
      };
    }
    return result;
  }

  /** A basic attack went off: clients on the attacker's map play its animation (B5.9b). */
  private announceSwing(attacker: EntityId, facing: number, animation: string): void {
    const spaceId = this.world().spaceOf(attacker)?.id;
    if (!spaceId) return;
    this.ctx.protocol.broadcast(
      swingMessage,
      { attacker, facing, animation },
      (conn) => conn.view?.spaceId === spaceId,
    );
  }

  /**
   * Whether the entity's basic attack waits for a swing the server made for it (`server`
   * in `basicAttack`: targeting keeps hitting a chosen enemy, B5.5). A client attack refused
   * in that wait was not early (B3.1b); one refused after its own swing was.
   */
  waitsForServerSwing(entity: EntityId): boolean {
    const a = this.combatants.get(entity);
    return !!a?.swing.server && this.cooling(a, this.now());
  }

  /**
   * How far a basic attack reaches, in pixels: the weapon type's range and the attacker's
   * attack range stat.
   */
  basicReach(entity: EntityId): number {
    const c = this.combatants.get(entity);
    const weapon = this.weaponOf(entity);
    return weapon.range + (c ? this.stat(c, this.settings().stats.range) : 0);
  }

  /**
   * Whether a basic attack must still wait: the attack time fixed at the last swing, or the
   * attack time now when that is longer. So a haste that ends mid-gap leaves no shorter
   * wait, and one that starts mid-gap (or a quicker weapon) does not cut the wait short.
   */
  private cooling(a: Combatant, now: number): boolean {
    const since = now - a.swing.at;
    return since < a.swing.ms || since < this.attackTime(a.entity);
  }

  /**
   * Milliseconds between basic attacks (B5.1b): the weapon type's `attack_ms` through the
   * `attackTime` formula with the attacker's attack speed stat, which buffs such as haste
   * raise. Never below `minAttackMs`, unless the weapon type's own time is shorter. Skills
   * that follow attack speed scale their cast times by it.
   */
  attackTime(entity: EntityId): number {
    const base = this.weaponOf(entity).attack_ms;
    const c = this.combatants.get(entity);
    if (!c) return base;
    const s = this.settings();
    const ms = this.compiled(s.attackTime, ATTACK_TIME_CONTEXT).evaluateNumber({
      variables: { attack_ms: base, attack_speed: this.stat(c, s.stats.attackSpeed) },
    });
    return Math.max(Math.min(base, s.minAttackMs), Number.isFinite(ms) ? Math.round(ms) : base);
  }

  /**
   * Resolves an attack: an instant hit finds targets with lag compensation and rolls damage
   * now; a projectile or zone is made here and hits as it flies or ticks (B5.2).
   */
  attack(attacker: EntityId, spec: AttackSpec): AttackResult {
    const a = this.combatants.get(attacker);
    if (!a) return { ok: false, reason: 'not_a_combatant' };
    if (a.dead) return { ok: false, reason: 'dead' };
    const world = this.world();
    const space = world.spaceOf(attacker);
    const at = world.position(attacker);
    if (!space || !at) return { ok: false, reason: 'not_on_map' };
    const effectContext = {
      source: attacker,
      target: null,
      spaceId: space.id,
      data: a.characterId === undefined ? {} : { characterId: a.characterId },
    };
    const bonuses = [...(spec.bonuses ?? [])];
    if (spec.costs?.length) {
      const check = this.ctx.effects.checkCosts(spec.costs, effectContext);
      if (!check.ok) return { ok: false, reason: 'cost', detail: check.reason };
      bonuses.push(...this.ctx.effects.commitCosts(spec.costs, effectContext));
    }
    const weapon = this.weaponOf(attacker);
    const strike: Strike = {
      attacker,
      spaceId: space.id,
      source: spec.source,
      weapon,
      kind: spec.kind ?? weapon.kind,
      percent: spec.damagePercent ?? 100,
      bonuses,
      ...(spec.element ? { element: spec.element } : {}),
      ...(spec.ignoreDefense ? { ignoreDefense: spec.ignoreDefense } : {}),
      effects: spec.effects ?? [],
      ...(spec.knockback === undefined ? {} : { knockback: Math.max(0, spec.knockback) }),
      ...(spec.pushAngle === undefined ? {} : { pushAngle: spec.pushAngle }),
      ...(spec.data ? { data: spec.data } : {}),
      ...(spec.triggered ? { triggered: true } : {}),
      ...(spec.tip && spec.tip.percent > 0 ? { tip: spec.tip } : {}),
      targets: spec.targets ?? 'enemy',
    };
    const origin = spec.origin ?? at;
    const facing = spec.facing ?? this.facing(attacker);
    a.fightAt = this.now();
    if (spec.spawn === 'projectile') {
      const projectile = spec.projectile ?? { speed: 300, range: 300 };
      return {
        ok: true,
        hits: [],
        spawned: this.missiles.fire(strike, projectile, origin, facing, spec),
      };
    }
    if (spec.spawn === 'zone') {
      const zone = this.missiles.zone(strike, spec.shape, spec.zone ?? {}, origin, facing, spec);
      return { ok: true, hits: [], spawned: [zone] };
    }
    const found = this.targetsIn(
      strike,
      spec.shape,
      origin,
      facing,
      Math.max(0, spec.rewindMs ?? 0),
    );
    // The chosen target goes first when the shape holds it (targeting, B5.5).
    if (spec.focus !== undefined) {
      const i = found.findIndex((f) => f.entity === spec.focus);
      if (i > 0) found.unshift(...found.splice(i, 1));
    }
    const hits: Hit[] = [];
    const struck = found.slice(0, spec.maxTargets ?? 1);
    struck.forEach(({ entity }, i) => {
      const scale = Math.max(0, 1 - ((spec.falloff ?? 0) * i) / 100);
      hits.push(...this.volley(strike, a, entity, spec.hits ?? 1, { scale }));
    });
    if (spec.chain && spec.chain.jumps >= 1 && struck.length > 0) {
      const done = new Set(struck.map((f) => f.entity));
      hits.push(...this.chain(strike, a, struck[0]!.entity, done, spec.chain, spec.hits ?? 1));
    }
    return { ok: true, hits };
  }

  /**
   * The hits of one attack on one target. They land together: the blink the first starts
   * does not stop the rest, and only the first pushes. An attacker killed on the way (by a
   * reflect) makes none of its other hits.
   */
  private volley(
    s: Strike,
    a: Combatant,
    target: EntityId,
    count: number,
    options: StrikeOptions,
  ): Hit[] {
    const out: Hit[] = [];
    const volley: Volley = { landed: false };
    for (let h = 0; h < count && !a.dead; h++) {
      const hit = this.strike(s, target, options, volley);
      if (!hit) break;
      out.push(hit);
      if (hit.invincible) break;
    }
    return out;
  }

  /**
   * A chain's jumps (B5.4c): from the target before, to the nearest enemy within range that
   * the attack has not hit, is not blinking and is not invincible; each jump is a hit of its
   * own (rolls, block, crit, defense, reflect, lifesteal), `falloff` percent weaker per jump,
   * pushing away from the target before. It stops when nobody is in range.
   */
  private chain(
    s: Strike,
    a: Combatant,
    first: EntityId,
    done: Set<EntityId>,
    chain: NonNullable<AttackSpec['chain']>,
    count: number,
  ): Hit[] {
    const world = this.world();
    const out: Hit[] = [];
    let from = first;
    for (let j = 1; j <= Math.floor(chain.jumps) && !a.dead; j++) {
      const at = world.position(from);
      if (!at || world.spaceOf(from)?.id !== s.spaceId) break;
      const next = this.targetsIn(s, { kind: 'circle', radius: chain.range }, at, 0).find(
        (f) => !done.has(f.entity) && !this.untouchable(this.combatants.get(f.entity)!),
      );
      if (!next) break;
      done.add(next.entity);
      const scale = Math.max(0, 1 - ((chain.falloff ?? 0) * j) / 100);
      out.push(
        ...this.volley(s, a, next.entity, count, { scale, angle: angleFrom(at, next.at, 0) }),
      );
      from = next.entity;
    }
    return out;
  }

  /**
   * Living targets of the strike's relation in a shape, nearest first, each tested where it
   * was `rewindMs` ago. Projectiles and zones search with no rewind.
   */
  targetsIn(strike: Strike, shape: HitShape, origin: Point, facing: number, rewindMs = 0): Found[] {
    const a = this.combatants.get(strike.attacker);
    if (!a) return [];
    const world = this.world();
    const relations = this.characters().relations;
    // Stealth (a status-effects special state, B5.4c) hides a target from hostile searches.
    const stealth = this.ctx.conditions.has(STATE);
    const found: Found[] = [];
    // Targets are found where they are now; a rewound one may have moved since.
    const moved = (rewindMs / 1000) * this.settings().maxTargetSpeed;
    const searchRadius = reach(shape) + SEARCH_MARGIN + moved;
    for (const entity of this.ctx.interest.near(strike.spaceId, origin, searchRadius)) {
      const t = this.combatants.get(entity);
      if (!t || t.dead || entity === strike.attacker) continue;
      if (world.spaceOf(entity)?.id !== strike.spaceId) continue;
      const relation = relations.get(this.actor(a), this.actor(t));
      if (strike.targets !== 'any' && relation !== strike.targets) continue;
      if (stealth && relation === 'enemy' && this.inState(entity, 'stealth')) continue;
      const p =
        (rewindMs > 0 ? this.movement().rewind(entity, rewindMs) : undefined) ??
        world.position(entity)!;
      const radius = this.radiusOf(entity);
      if (!overlaps(shape, origin, facing, p, radius)) continue;
      found.push({
        entity,
        at: { x: p.x, y: p.y },
        radius,
        distance: Math.hypot(p.x - origin.x, p.y - origin.y),
      });
    }
    return found.sort((x, y) => x.distance - y.distance);
  }

  /**
   * One hit of a strike on a target: the roll, the damage, the miss or the block, then its
   * reaction, effects, lifesteal and reflect. A strike of 0 percent rolls no damage: on a
   * friend (a heal or a buff) it only runs its effects; on an enemy (a stun with no damage)
   * it must still land, it can be blocked, and it angers. A blinking target (B5.1c) takes
   * nothing from it, unless an earlier hit in the same `volley` (of the same attack) started
   * the blink. Projectiles and zones of an attacker that died still hit, as they were made.
   */
  strike(
    s: Strike,
    target: EntityId,
    options: StrikeOptions = {},
    volley?: Volley,
  ): Hit | undefined {
    const a = this.combatants.get(s.attacker);
    const t = this.combatants.get(target);
    if (!a || !t || t.dead) return undefined;
    const scale = options.scale ?? 1;
    const percent = options.percent ?? s.percent;
    const angle = options.angle ?? s.pushAngle ?? this.awayFrom(s, a, t);
    const hostile =
      s.targets === 'enemy' ||
      (s.targets === 'any' &&
        this.characters().relations.get(this.actor(a), this.actor(t)) === 'enemy');
    const none = { target, amount: 0, critical: false, missed: false, blocked: false };
    if (percent <= 0 && !hostile) {
      this.runEffects(s, a, target, angle);
      return { ...none, killed: t.dead };
    }
    // Inside the blink, or while invincible (a status, B5.4c), a hit does nothing at all: no
    // roll, threat, effects or message, and it starts no blink. Only the other hits of the
    // attack that started a blink still land.
    if (!volley?.landed && this.untouchable(t)) {
      return { ...none, killed: false, invincible: true };
    }
    a.fightAt = this.now();
    const missed = !this.lands(a, t, s.bonuses);
    const blocked = !missed && this.blocks(t);
    if (missed || blocked || percent <= 0) {
      if (!missed) this.angered(t, s.attacker);
      if (!missed && !blocked) this.runEffects(s, a, target, angle);
      this.announceHit(s.spaceId, s.attacker, t, { missed, blocked, hit: true });
      // Counters fire on a dodge or a block (B5.4c).
      if (missed || blocked) {
        this.ctx.events.emit(standardEvents.entityEvaded, {
          spaceId: s.spaceId,
          target,
          source: s.attacker,
          outcome: missed ? 'dodged' : 'blocked',
          ...(s.triggered ? { triggered: true } : {}),
        });
      }
      return { ...none, missed, blocked, killed: t.dead };
    }
    // The tip ring (B5.11): far enough from the attacker, the hit does more.
    const tip = s.tip !== undefined && this.beyond(a, t, s.tip.from);
    const roll = this.roll(a, t, s, tip ? percent * (1 + s.tip!.percent / 100) : percent);
    // At least 1, unless the target is immune; then at most the cap.
    const cap = this.settings().damageCap;
    const rolled = roll.immune ? 0 : Math.max(1, Math.round(roll.amount * scale));
    const amount = cap > 0 ? Math.min(cap, rolled) : rolled;
    if (amount <= 0) {
      this.angered(t, s.attacker);
      this.announceHit(s.spaceId, s.attacker, t, { hit: true });
      this.runEffects(s, a, target, angle);
      return { ...none, killed: t.dead };
    }
    const taken = this.take(target, amount, {
      source: s.attacker,
      kind: s.kind,
      critical: roll.critical,
      ...(s.element ? { element: s.element } : {}),
      hit: true,
      ...(tip ? { tip: true } : {}),
      ...(s.triggered ? { triggered: true } : {}),
    });
    // A hit that did something (HP, a shield or MP) and did not kill: the blink and the
    // push, once for all the hits of one attack. The push takes its distance from the
    // strike's knockback effect, so that effect is left out of the effects here.
    if (taken.done > 0 && !t.dead && !volley?.landed) {
      if (volley) volley.landed = true;
      this.react(s, t, angle);
    }
    this.runEffects(s, a, target, angle, false);
    this.lifestealAndReflect(s, a, t, taken.done);
    return { ...none, amount: taken.dealt, critical: roll.critical, killed: t.dead };
  }

  /** Whether the target's centre is at least `from` pixels from the attacker's (the tip ring). */
  private beyond(a: Combatant, t: Combatant, from: number): boolean {
    const world = this.world();
    const p = world.position(a.entity);
    const q = world.position(t.entity);
    return !!p && !!q && Math.hypot(q.x - p.x, q.y - p.y) >= from;
  }

  /** The way a hit pushes by default: away from the attacker, or along its facing on top of it. */
  private awayFrom(s: Strike, a: Combatant, t: Combatant): number {
    const world = this.world();
    const from = world.spaceOf(a.entity)?.id === s.spaceId ? world.position(a.entity) : undefined;
    const to = world.position(t.entity);
    const facing = this.facing(a.entity);
    return from && to ? angleFrom(from, to, facing) : facing;
  }

  /**
   * After a hit that did damage: lifesteal heals the attacker a share of it, then a living
   * target reflects a share back. Reflected damage is taken like any damage (reduction,
   * shields, mana shield) but never reflects again and steals no life, so nothing loops.
   * Neither reaches an attacker that left the map since (a zone or projectile it left
   * behind): nothing comes back across maps.
   */
  private lifestealAndReflect(s: Strike, a: Combatant, t: Combatant, done: number): void {
    if (!(done > 0) || this.world().spaceOf(a.entity)?.id !== s.spaceId) return;
    const stats = this.settings().stats;
    const lifesteal = this.stat(a, stats.lifesteal, s.bonuses);
    if (lifesteal > 0) this.heal(a.entity, (done * lifesteal) / 100, a.entity);
    if (t.dead) return;
    const reflect = this.stat(t, stats.reflect);
    if (reflect > 0) {
      this.take(a.entity, (done * reflect) / 100, {
        source: t.entity,
        kind: 'true',
        reflected: true,
      });
    }
  }

  /** A hit landed without damage: the target is in combat and knows who hit it. */
  private angered(t: Combatant, attacker: EntityId): void {
    t.fightAt = this.now();
    t.threat.set(attacker, t.threat.get(attacker) ?? 0);
  }

  /**
   * The strike's effects on one target, through the effect registry. `knockbackAngle` in
   * the data sends a `combat.knockback` the way the hit came from; without `pushes` (a hit
   * that did damage, which pushes in its reaction) a `combat.knockback` is left out.
   */
  private runEffects(
    s: Strike,
    a: Combatant,
    target: EntityId,
    angle: number,
    pushes = true,
  ): void {
    const effects = pushes ? s.effects : s.effects.filter((e) => !MOVES.has(e.type));
    if (!effects.length) return;
    const data = {
      ...s.data,
      ...(a.characterId === undefined ? {} : { characterId: a.characterId }),
      knockbackAngle: angle,
    };
    void this.ctx.effects
      .run(effects, { source: s.attacker, target, spaceId: s.spaceId, data })
      .catch((err: unknown) =>
        this.ctx.log.error('attack effect failed', { source: s.source, err: String(err) }),
      );
  }

  /** The collision grid of a map space, for projectiles hitting walls. */
  gridOf(spaceId: string): MapGrid | undefined {
    return this.world().instance(spaceId)?.grid;
  }

  /** The angle an entity faces: its movement facing, else down. */
  private facing(entity: EntityId): number {
    return facingAngle(this.movement().mover(entity)?.facing ?? 2);
  }

  /** The angle in radians an entity faces, as attacks take it by default (skills' dashes). */
  facingOf(entity: EntityId): number {
    return this.facing(entity);
  }

  private compiled(source: string, context: string): CompiledExpression {
    const key = `${context}\n${source}`;
    let f = this.formulas.get(key);
    if (!f) this.formulas.set(key, (f = this.ctx.expressions.compile(source, context)));
    return f;
  }

  /**
   * Heal power (B5.13): a `combat.power` formula for a heal or a shield, with the caster's
   * stats (`heal_power` is the stat settings name, or the skill's own in `data.healStat`),
   * the skill's level (`data.skillLevel`) and the target's maximum HP. 0 for an empty
   * formula, a caster combat does not know (a fixed amount still works) or one that does not
   * compile (logged); never negative.
   */
  power(
    source: string,
    caster: EntityId | null,
    target: EntityId | null,
    data: Record<string, unknown> | undefined = undefined,
  ): number {
    if (!source.trim()) return 0;
    const stats = this.settings().stats;
    const c = caster === null ? undefined : this.combatants.get(caster);
    const t = target === null ? undefined : this.combatants.get(target);
    const named = (key: unknown, fallback: string) =>
      typeof key === 'string' && key !== '' ? key : fallback;
    const level = data?.skillLevel;
    try {
      const value = this.compiled(source, POWER_CONTEXT).evaluateNumber({
        variables: {
          heal_power: c ? this.stat(c, named(data?.healStat, stats.healPower)) : 0,
          tick_power: c ? this.stat(c, named(data?.tickStat, stats.tickPower)) : 0,
          skill_level: typeof level === 'number' ? level : 0,
          level: c ? this.level(c) : 1,
          target_level: t ? this.level(t) : 1,
          target_max_hp: t ? this.maxHp(t) : 0,
        },
        functions: {
          'c.stat': (key) => (c ? this.stat(c, String(key)) : 0),
          't.stat': (key) => (t ? this.stat(t, String(key)) : 0),
        },
        random: this.random,
      });
      return Number.isFinite(value) ? Math.max(0, value) : 0;
    } catch (err) {
      this.ctx.log.error('power formula failed', { source, err: String(err) });
      return 0;
    }
  }

  /** Damage formula environment: `a.stat`, `d.stat`, `level` and `target_level`. */
  private damageEnv(
    a: Combatant,
    d: Combatant,
    bonuses: readonly StatBonus[],
    weapon: WeaponType,
  ): ExprEnv {
    return {
      variables: { level: this.level(a), target_level: this.level(d) },
      functions: {
        'a.stat': (key) => this.stat(a, String(key), bonuses, weapon),
        // The defender's own words: its weapon type's stats, then its job's.
        'd.stat': (key) => this.stat(d, String(key), [], this.weaponOf(d.entity)),
      },
      random: this.random,
    };
  }

  /** Whether a hit lands: the attacker's accuracy, the target's avoidability and the level gap. */
  private lands(a: Combatant, d: Combatant, bonuses: readonly StatBonus[]): boolean {
    const s = this.settings();
    const hitChance = this.compiled(s.hitChance, HIT_CONTEXT).evaluateNumber({
      variables: {
        accuracy: this.stat(a, s.stats.accuracy, bonuses),
        avoid: this.stat(d, s.stats.avoid),
        level_gap: this.level(d) - this.level(a),
      },
    });
    return this.random() < hitChance;
  }

  /** Whether a landed hit is blocked: `blockRate` plus the target's block stat, in percent. */
  private blocks(d: Combatant): boolean {
    const s = this.settings();
    const chance = s.blockRate + this.stat(d, s.stats.blockRate);
    return chance > 0 && this.random() * 100 < chance;
  }

  /**
   * One landed hit's damage: the weapon's range, skill percent, crit, boss damage, then
   * defense (less what the attack ignores) and the level gap, then the target's resistance.
   */
  private roll(
    a: Combatant,
    d: Combatant,
    strike: Strike,
    percent: number,
  ): { amount: number; critical: boolean; immune: boolean } {
    const s = this.settings();
    const { weapon, bonuses } = strike;
    const env = this.damageEnv(a, d, bonuses, weapon);
    const max = this.compiled(weapon.damage_max, DAMAGE_CONTEXT).evaluateNumber(env);
    // A weapon mastery passive (B5.4c) adds its points to the weapon type's mastery.
    const mastery = clamp(weapon.mastery_percent + this.stat(a, s.stats.mastery, bonuses), 0, 100);
    const min = weapon.damage_min.trim()
      ? this.compiled(weapon.damage_min, DAMAGE_CONTEXT).evaluateNumber(env)
      : (max * mastery) / 100;
    const lo = Math.min(min, max);
    let damage = (lo + (Math.max(min, max) - lo) * this.random()) * (percent / 100);
    const critical = this.random() * 100 < s.critRate + this.stat(a, s.stats.critRate, bonuses);
    if (critical) damage *= 1 + (s.critDamage + this.stat(a, s.stats.critDamage, bonuses)) / 100;
    if (d.options?.boss) {
      damage *= Math.max(0, 1 + this.stat(a, s.stats.bossDamage, bonuses) / 100);
    }
    // Ignore-defense sources multiply (MapleStory): 30 and 50 leave 0.7 * 0.5 of it. Only
    // defense above 0 is ignored: a debuffed target's negative defense stays.
    const kept =
      (1 - clamp(this.stat(a, s.stats.ignoreDefense, bonuses), 0, 100) / 100) *
      (1 - clamp(strike.ignoreDefense ?? 0, 0, 100) / 100);
    const full = this.stat(d, strike.kind === 'magic' ? s.stats.magicDefense : s.stats.defense);
    const defense = full > 0 ? full * kept : full;
    damage = this.compiled(s.mitigation, MITIGATION_CONTEXT).evaluateNumber({
      variables: { damage, defense, level_gap: this.level(d) - this.level(a) },
    });
    const resist = this.resistFactor(d, strike.kind, strike.element);
    return { amount: damage * resist, critical: critical && resist > 0, immune: resist <= 0 };
  }

  /**
   * The share of damage left after the target's resistance to the hit's kind (`physical`
   * or `magic`) and its element: each at most 100 (immune), below 0 for a weakness.
   */
  private resistFactor(d: Combatant, kind: string, element: string | undefined): number {
    let factor = 1;
    for (const key of new Set(element ? [kind, element] : [kind])) {
      factor *= 1 - Math.min(100, this.resistance(d, key)) / 100;
    }
    return factor;
  }

  /** A target's resistance to an element, in percent: its own table plus the resist stat. */
  private resistance(d: Combatant, key: string): number {
    const row = this.ctx.content.snapshot().get(elements, key);
    const own = d.options?.resistances?.[key] ?? 0;
    return own + (row?.resist_stat ? this.stat(d, row.resist_stat) : 0);
  }

  // ---------------------------------------------------------------- HP (the only writer)

  /**
   * Takes HP and returns what was dealt: damage effects, damage over time and the like,
   * which are not hits (no roll, defense, block or cap). Physical and magic damage (the
   * default is physical) meets the target's resistance to its kind and element; true
   * damage does not. Then as every damage: the damage reduction stat, shields, a mana
   * shield's share from MP, and HP takes the rest. Records the damage for loot and EXP
   * shares and as threat; at 0 HP the target dies.
   */
  damage(target: EntityId, amount: number, options: DamageOptions = {}): number {
    const t = this.combatants.get(target);
    const kind = options.kind ?? 'physical';
    const resist = t && kind !== 'true' ? this.resistFactor(t, kind, options.element) : 1;
    return this.take(target, amount * resist, options).dealt;
  }

  /**
   * Damage taken, in this order: reduction, shields, mana shield, HP. Returns the HP taken
   * (`dealt`) and what it did in all (HP, shields and MP): `done`.
   */
  private take(
    target: EntityId,
    amount: number,
    options: DamageOptions & {
      reflected?: boolean;
      hit?: boolean;
      tip?: boolean;
      triggered?: boolean;
    },
  ): { dealt: number; done: number } {
    const t = this.combatants.get(target);
    if (!t || t.dead || !(amount > 0)) return { dealt: 0, done: 0 };
    // Invincible (a status, B5.4c) or invulnerable (B5.8): nothing hurts it, hit or not.
    if (t.options?.invulnerable || this.inState(target, 'invincible')) return { dealt: 0, done: 0 };
    const s = this.settings();
    const space = this.world().spaceOf(target);
    const reduction = clamp(this.stat(t, s.stats.reduction), 0, s.maxReduction);
    const taken = amount * (1 - reduction / 100);
    const absorbed = Math.min(t.shield, taken);
    t.shield -= absorbed;
    const mana = this.manaShield(t, taken - absorbed);
    const dealt = Math.min(t.hp, Math.max(0, Math.round(taken - absorbed - mana)));
    t.hp -= dealt;
    // A hit that kills is final: the target is dead before anyone hears of the damage, so
    // what a listener does (a proc, a counter, a low-HP trigger, B5.4c) finds no living
    // target, cannot heal it back and cannot kill it a second time.
    const lethal = t.hp <= 0;
    if (lethal) t.dead = true;
    const done = dealt + absorbed + mana;
    const now = this.now();
    t.fightAt = now;
    const source = options.source ?? null;
    const attacker = source === null ? undefined : this.combatants.get(source);
    if (source !== null) {
      t.damageBy.set(source, (t.damageBy.get(source) ?? 0) + dealt);
      t.threat.set(source, (t.threat.get(source) ?? 0) + done * s.threatPerDamage);
      if (attacker) attacker.fightAt = now;
    }
    if (space) {
      // Clients see this number before any a listener's trigger makes (a proc, B5.4c).
      this.announceHit(space.id, source, t, {
        amount: dealt,
        critical: options.critical ?? false,
        reflected: options.reflected ?? false,
        absorbed: absorbed + mana,
        hit: options.hit ?? false,
      });
      this.ctx.events.emit(standardEvents.entityDamaged, {
        spaceId: space.id,
        target,
        source,
        amount: dealt,
        kind: options.kind ?? 'physical',
        critical: options.critical ?? false,
        ...(options.element ? { element: options.element } : {}),
        ...(options.hit ? { hit: true } : {}),
        ...(options.tip ? { tip: true } : {}),
        ...(options.triggered ? { triggered: true } : {}),
      });
    }
    if (lethal) this.die(t, source, space?.id);
    else this.changed(t);
    return { dealt, done };
  }

  /**
   * A player's mana shield: its share (the mana shield stat, in percent) of the damage left
   * after shields, paid from MP through characters; what MP cannot pay falls to HP.
   * Monsters and NPCs have no MP.
   */
  private manaShield(t: Combatant, rest: number): number {
    if (t.characterId === undefined || !(rest > 0)) return 0;
    const s = this.settings();
    const share = Math.min(100, this.stat(t, s.stats.manaShield));
    if (!(share > 0)) return 0;
    const stats = this.characters().stats;
    try {
      const mp = Math.floor(stats.resource(t.characterId, s.manaShieldResource).value);
      const paid = Math.min(mp, Math.round((rest * share) / 100));
      return paid > 0 && stats.spend(t.characterId, s.manaShieldResource, paid) ? paid : 0;
    } catch {
      // The game has no such resource (or named HP, which only combat writes).
      return 0;
    }
  }

  /**
   * Restores HP up to the maximum; whoever fights the healed entity grows angry at the
   * healer. Clients on the map see its number (`combat.healed`) unless it is `quiet`
   * (regeneration, a level-up's refill).
   */
  heal(
    target: EntityId,
    amount: number,
    source: EntityId | null = null,
    options: { quiet?: boolean } = {},
  ): number {
    const t = this.combatants.get(target);
    if (!t || t.dead || !(amount > 0)) return 0;
    const healed = Math.min(this.maxHp(t) - t.hp, Math.round(amount));
    if (healed <= 0) return 0;
    t.hp += healed;
    if (source !== null) {
      for (const other of this.combatants.values()) {
        if (!other.threat.has(target)) continue;
        other.threat.set(
          source,
          (other.threat.get(source) ?? 0) + healed * this.settings().threatPerHeal,
        );
      }
    }
    const space = this.world().spaceOf(target);
    if (space) {
      this.ctx.events.emit(standardEvents.entityHealed, {
        spaceId: space.id,
        target,
        source,
        amount: healed,
      });
      if (!options.quiet) {
        this.ctx.protocol.broadcast(
          healedMessage,
          {
            source: source ?? 0,
            target,
            amount: healed,
            hp: Math.round(t.hp),
            maxHp: Math.round(this.maxHp(t)),
          },
          (conn) => conn.view?.spaceId === space.id,
        );
      }
    }
    this.changed(t);
    return healed;
  }

  /** Adds a shield that absorbs damage before HP. */
  shield(target: EntityId, amount: number): void {
    const t = this.combatants.get(target);
    if (!t || t.dead || !(amount > 0)) return;
    t.shield += amount;
    this.changed(t);
  }

  /** Pays an HP cost (skills); refused when it would kill. */
  spendHp(entity: EntityId, amount: number): boolean {
    const t = this.combatants.get(entity);
    if (!t || t.dead || t.hp <= amount) return false;
    t.hp -= Math.round(amount);
    this.changed(t);
    return true;
  }

  /**
   * Brings a dead entity back with a share of its HP (skills, items, respawn). A player
   * cannot be hit for `reviveBlinkMs` after.
   */
  revive(entity: EntityId, hpPercent = 100): boolean {
    const t = this.combatants.get(entity);
    if (!t?.dead) return false;
    t.dead = false;
    t.hp = Math.max(1, Math.round((this.maxHp(t) * hpPercent) / 100));
    this.changed(t);
    const space = this.world().spaceOf(entity);
    // Clients stand the body up (B5.9b): those on its map, and its own (a wake-up in town
    // has just moved it to another map).
    if (space) {
      this.ctx.protocol.broadcast(
        revivedMessage,
        { target: entity },
        (conn) => conn.view?.spaceId === space.id || conn.view?.entity === entity,
      );
    }
    if (t.characterId !== undefined) this.blink(entity, this.settings().reviveBlinkMs);
    if (t.characterId !== undefined && space) {
      this.ctx.events.emit(standardEvents.entityRevived, {
        characterId: t.characterId,
        entity,
        spaceId: space.id,
      });
    }
    return true;
  }

  private die(t: Combatant, killer: EntityId | null, spaceId: string | undefined): void {
    t.dead = true;
    t.hp = 0;
    t.shield = 0;
    // No blink or flinch outlives a death: a revive starts its own blink.
    t.flinchUntil = -Infinity;
    t.blinkUntil = -Infinity;
    const contributors = [...t.damageBy].map(([entity, damage]) => ({ entity, damage }));
    t.damageBy.clear();
    t.threat.clear();
    // The dead are nobody's target any more.
    for (const other of this.combatants.values()) other.threat.delete(t.entity);
    this.changed(t);
    if (!spaceId) return;
    this.ctx.events.emit(standardEvents.entityKilled, {
      spaceId,
      target: t.entity,
      killer,
      contributors,
      ...(t.characterId === undefined ? {} : { characterId: t.characterId }),
      ...(t.options?.mobId === undefined ? {} : { mobId: t.options.mobId }),
    });
    this.ctx.protocol.broadcast(
      diedMessage,
      { target: t.entity, killer: killer ?? 0 },
      (conn) => conn.view?.spaceId === spaceId,
    );
  }

  /** Saves a player's HP through characters and tells its client (Review D13). */
  private changed(t: Combatant): void {
    if (t.characterId === undefined) return;
    try {
      this.characters().stats.saveHp(t.characterId, t.hp);
    } catch (err) {
      this.ctx.log.warn('saving HP failed', { characterId: t.characterId, err: String(err) });
    }
    this.tellHealth(t);
  }

  /**
   * Tells a player's client its HP as it is now (`combat.health`): on entering the world,
   * and when a stat change moves its maximum (B5.9's HUD).
   */
  sendHealth(characterId: number): void {
    const entity = this.players.get(characterId);
    const t = entity === undefined ? undefined : this.combatants.get(entity);
    if (t) this.tellHealth(t);
  }

  private tellHealth(t: Combatant): void {
    const conn = this.ctx.connections.list().find((c) => c.view?.entity === t.entity);
    if (!conn) return;
    // Shown capped, never changed here: a stat change can lower the maximum for a moment
    // (a passive put back), and HP must not drop with it.
    const max = this.maxHp(t);
    conn.send(healthMessage, {
      hp: Math.max(0, Math.round(Math.min(t.hp, max))),
      maxHp: Math.max(0, Math.round(max)),
      shield: Math.round(t.shield),
      dead: t.dead,
    });
  }

  // ---------------------------------------------------------------- life (B5.9)

  /**
   * What combat does for characters' deaths (Review D40): characters owns the respawn and
   * `revive`, but only combat changes HP, and combat moves the entity (core-world,
   * movement). Registered in characters' `deaths.life` at start.
   */
  readonly life: LifeProvider = {
    revive: (characterId, hpPercent, place) => this.revivePlayer(characterId, hpPercent, place),
    refill: (characterId) => {
      const entity = this.players.get(characterId);
      const t = entity === undefined ? undefined : this.combatants.get(entity);
      if (!t || t.dead || entity === undefined) return;
      this.heal(entity, this.maxHp(t) - t.hp, null, { quiet: true });
    },
    dead: (characterId) => {
      const entity = this.players.get(characterId);
      return entity !== undefined && this.isDead(entity);
    },
    wakesAt: (characterId, place) => {
      const entity = this.players.get(characterId);
      const space = entity === undefined ? undefined : this.world().spaceOf(entity);
      if (!space) return undefined;
      // A map with no town to go to (its return map unset, itself, or gone) wakes at its start.
      if (place === 'town' && this.world().returnPoint(space.id, entity).spaceId === space.id) {
        return 'spawn';
      }
      return place;
    },
  };

  /**
   * Wakes a dead player at `place`: the nearest town (core-world's `returnPoint`: its map's
   * return map, in the same copy of the world during a test play), the map's spawn point, or
   * where it lies; then revives it there with the revive blink.
   */
  private revivePlayer(characterId: number, hpPercent: number, place: RevivePlace): boolean {
    const entity = this.players.get(characterId);
    const t = entity === undefined ? undefined : this.combatants.get(entity);
    const world = this.world();
    const space = entity === undefined ? undefined : world.spaceOf(entity);
    if (entity === undefined || !t?.dead || !space) return false;
    if (place !== 'here') {
      const to =
        place === 'town' ? world.returnPoint(space.id, entity) : world.spawnPoint(space.id);
      // On the same map it is a warp (the client drops its prediction); to another, a map
      // change (movement and sessions tell the client).
      if (to.spaceId === space.id) this.movement().teleport(entity, to.x, to.y);
      else world.moveTo(entity, to.spaceId, { x: to.x, y: to.y });
    }
    return this.revive(entity, hpPercent);
  }

  private announceHit(
    spaceId: string,
    source: EntityId | null,
    t: Combatant,
    hit: Shown = {},
  ): void {
    this.ctx.protocol.broadcast(
      hitMessage,
      {
        source: source ?? 0,
        target: t.entity,
        amount: Math.max(0, Math.round(hit.amount ?? 0)),
        critical: hit.critical ?? false,
        missed: hit.missed ?? false,
        hp: Math.max(0, Math.round(t.hp)),
        maxHp: Math.max(0, Math.round(this.maxHp(t))),
        blocked: hit.blocked ?? false,
        reflected: hit.reflected ?? false,
        absorbed: Math.max(0, Math.round(hit.absorbed ?? 0)),
        hit: hit.hit ?? false,
      },
      (conn) => conn.view?.spaceId === spaceId,
    );
  }

  // ---------------------------------------------------------------- hit reactions (B5.1c)

  /**
   * A hit did damage: a player blinks (cannot be hit for `blinkMs`), and the target is
   * pushed along `angle` and flinches, unless its knockback resistance holds (one roll for
   * both). The push is the strike's `combat.knockback` effect's distance when it has one,
   * else its own knockback, else the setting.
   */
  private react(s: Strike, t: Combatant, angle: number): void {
    const settings = this.settings();
    const now = this.now();
    const blinks = t.characterId !== undefined && settings.blinkMs > 0;
    if (blinks) t.blinkUntil = Math.max(t.blinkUntil, now + settings.blinkMs);
    // A pull (B5.4c) goes towards the attacker instead, and never past it.
    const pull = effectDistance(s.effects, PULL_EFFECT);
    const toward = pull === undefined ? undefined : this.towards(t, s.attacker, pull);
    const distance =
      toward?.distance ??
      (pull === undefined
        ? (effectDistance(s.effects, KNOCKBACK_EFFECT) ?? s.knockback ?? settings.knockback)
        : 0);
    const reacts = !this.push(t, toward?.angle ?? angle, distance).resisted;
    if (reacts) this.flinch(t, now);
    if (blinks || (reacts && (distance > 0 || settings.flinchMs > 0))) this.announceReaction(t);
  }

  /**
   * Pushes an entity `distance` pixels along `angle` (radians) with movement's collision:
   * walls, the map's edge, object shapes and cliffs stop it, as they stop walking. Its
   * knockback resistance (a percent chance, 100 always) can stop the push and the flinch
   * that comes with it. Nothing happens to the dead, the blinking, or an entity combat does
   * not know or that is not on a map. The `combat.knockback` effect calls this when it runs
   * on its own or on a hit that did no damage (a hit that did damage pushes in its reaction).
   */
  knockback(target: EntityId, angle: number, distance: number): Knocked | undefined {
    const t = this.combatants.get(target);
    if (!t || t.dead || this.untouchable(t) || !this.world().spaceOf(target)) return undefined;
    const pushed = this.push(t, angle, distance);
    if (!pushed.resisted) {
      this.flinch(t, this.now());
      this.announceReaction(t);
    }
    return pushed;
  }

  /**
   * The resistance roll and the move, at most `MAX_KNOCKBACK` pixels (collision steps grow
   * with the distance); the flinch is the caller's.
   */
  private push(t: Combatant, angle: number, distance: number): Knocked {
    const world = this.world();
    const settings = this.settings();
    const at = world.position(t.entity);
    const here = { x: at?.x ?? 0, y: at?.y ?? 0 };
    const resist = this.stat(t, settings.stats.knockbackResist);
    if (resist >= 100 || (resist > 0 && this.random() * 100 < resist)) {
      return { ...here, resisted: true };
    }
    if (!at || !(distance > 0) || !Number.isFinite(angle) || !world.spaceOf(t.entity)) {
      return { ...here, resisted: false };
    }
    const d = Math.min(distance, MAX_KNOCKBACK);
    t.pushes++;
    if (settings.largeKnockback > 0 && d >= settings.largeKnockback) t.largePushes++;
    const moved = this.move(t.entity, Math.cos(angle) * d, Math.sin(angle) * d);
    return { x: moved.x, y: moved.y, resisted: false };
  }

  /** A collision move: a mover at its own size, anything else at its size for hits. */
  private move(entity: EntityId, dx: number, dy: number): { x: number; y: number } {
    const movement = this.movement();
    const radius = movement.mover(entity) ? undefined : this.radiusOf(entity);
    return movement.tryMove(entity, dx, dy, radius);
  }

  /** An entity's size for hits, in pixels: its own, a mover's, or 8. */
  radiusOf(entity: EntityId): number {
    return (
      this.combatants.get(entity)?.options?.radius ??
      this.movement().mover(entity)?.radius ??
      DEFAULT_RADIUS
    );
  }

  /**
   * The pushes an entity has taken since it joined combat, and how many were large (at
   * least `largeKnockback` pixels): skills tells a push from the caster walking, and a large
   * one cancels a cast (design 9.3). A resisted push is not counted; 0 for an unknown entity.
   */
  knockbacks(entity: EntityId): { pushes: number; large: number } {
    const t = this.combatants.get(entity);
    return { pushes: t?.pushes ?? 0, large: t?.largePushes ?? 0 };
  }

  private flinch(t: Combatant, now: number): void {
    const ms = this.settings().flinchMs;
    if (ms > 0) t.flinchUntil = Math.max(t.flinchUntil, now + ms);
  }

  /**
   * Makes an entity unhittable for `ms` from now, or longer if it already is: the blink
   * after a respawn (B5.9), or an invincible skill state (B5.4c). 0 does nothing.
   */
  blink(entity: EntityId, ms: number): void {
    const t = this.combatants.get(entity);
    if (!t || t.dead || !(ms > 0)) return;
    t.blinkUntil = Math.max(t.blinkUntil, this.now() + ms);
    this.announceReaction(t);
  }

  /** Whether hits do nothing to it now: the blink after a hit or a revive. */
  blinking(entity: EntityId): boolean {
    const t = this.combatants.get(entity);
    return !!t && this.blinkingNow(t);
  }

  private blinkingNow(t: Combatant): boolean {
    return this.now() < t.blinkUntil;
  }

  /**
   * Blinking, invincible from a status (B5.4c) or made invulnerable (`invulnerable` in `add`
   * options, B5.8): hits and pushes do nothing to it.
   */
  private untouchable(t: Combatant): boolean {
    return !!t.options?.invulnerable || this.blinkingNow(t) || this.inState(t.entity, 'invincible');
  }

  /**
   * A status-effects special state (design 9.6, B5.4c), asked through the condition
   * `status-effects.state` as `status-effects.blocked` is asked (Review D31, D36); without
   * that module nobody is in one.
   */
  private inState(entity: EntityId, state: 'stealth' | 'invincible'): boolean {
    return (
      this.ctx.conditions.has(STATE) &&
      this.ctx.conditions.evaluate({ condition: STATE, params: { state } }, entity)
    );
  }

  /** Whether enemies cannot find or hit it now (a stealth status, B5.4c). */
  hidden(entity: EntityId): boolean {
    return this.inState(entity, 'stealth');
  }

  /** Whether nothing hurts it now: the blink, an invincible status (B5.4c) or invulnerable. */
  invincible(entity: EntityId): boolean {
    const t = this.combatants.get(entity);
    return !!t && this.untouchable(t);
  }

  // ---------------------------------------------------------------- moves and aggro (B5.4c)

  /**
   * The way and distance a pull of `t` towards `source` goes: never past it (they end side
   * by side), and nothing across maps.
   */
  private towards(
    t: Combatant,
    source: EntityId,
    distance: number,
  ): { angle: number; distance: number } {
    const world = this.world();
    const from = world.position(t.entity);
    const to = world.position(source);
    if (!from || !to || world.spaceOf(source)?.id !== world.spaceOf(t.entity)?.id) {
      return { angle: 0, distance: 0 };
    }
    const gap =
      Math.hypot(to.x - from.x, to.y - from.y) - this.radiusOf(t.entity) - this.radiusOf(source);
    return { angle: angleFrom(from, to, 0), distance: Math.max(0, Math.min(distance, gap)) };
  }

  /**
   * Pulls a target up to `distance` pixels towards `source` (a harpoon, design 9.4), never
   * past it, with the push rules: knockback resistance (one roll for the pull and its
   * flinch), walls, the map's edge, object shapes and cliffs, at most 512 pixels. The dead,
   * the blinking and the invincible are not pulled. A hit that does damage and holds a
   * `combat.pull` effect pulls in its reaction instead of pushing.
   */
  pull(target: EntityId, source: EntityId, distance: number): Knocked | undefined {
    const t = this.combatants.get(target);
    if (!t || t.dead || target === source || this.untouchable(t)) return undefined;
    if (!this.world().spaceOf(target)) return undefined;
    const way = this.towards(t, source, distance);
    const pulled = this.push(t, way.angle, way.distance);
    if (!pulled.resisted) {
      this.flinch(t, this.now());
      this.announceReaction(t);
    }
    return pulled;
  }

  /**
   * Moves an entity up to `distance` pixels along `angle` (radians) with movement's
   * collision: a dash (design 9.1). Walls, the map's edge, object shapes and cliffs stop it,
   * as they stop walking; other entities do not. The entity moves itself, so no resistance
   * applies. At most 512 pixels. Undefined for the dead or an entity not on a map.
   */
  dash(entity: EntityId, angle: number, distance: number): Moved | undefined {
    const at = this.standing(entity);
    if (!at || !Number.isFinite(angle)) return undefined;
    const d = clamp(distance, 0, MAX_KNOCKBACK);
    const to = d > 0 ? this.move(entity, Math.cos(angle) * d, Math.sin(angle) * d) : at;
    return { from: at, to: { x: to.x, y: to.y }, moved: Math.hypot(to.x - at.x, to.y - at.y) };
  }

  /**
   * Puts an entity at `to` at once: a blink or teleport (design 9.1). It crosses other
   * entities but not walls, cliffs or object shapes: where the straight way is blocked it
   * stops there. At most 512 pixels. Its client drops its prediction, as for a warp.
   */
  teleport(entity: EntityId, to: Point): Moved | undefined {
    const at = this.standing(entity);
    if (!at) return undefined;
    const length = Math.hypot(to.x - at.x, to.y - at.y);
    const k = length > MAX_KNOCKBACK ? MAX_KNOCKBACK / length : 1;
    const end = length > 0 ? this.move(entity, (to.x - at.x) * k, (to.y - at.y) * k) : at;
    this.movement().teleport(entity, end.x, end.y);
    return { from: at, to: { x: end.x, y: end.y }, moved: Math.hypot(end.x - at.x, end.y - at.y) };
  }

  /** Where a living combatant on a map stands. */
  private standing(entity: EntityId): Point | undefined {
    const c = this.combatants.get(entity);
    const world = this.world();
    const at = world.position(entity);
    if (!c || c.dead || !at || !world.spaceOf(entity)) return undefined;
    return { x: at.x, y: at.y };
  }

  /**
   * Puts `source` first on the target's threat table (a taunt, design 9.4), `extra` above
   * whoever was first. Monster AI picks its target there (B5.6). False for the dead, an
   * entity combat does not know, or the source itself.
   */
  taunt(target: EntityId, source: EntityId, extra = 1): boolean {
    const t = this.combatants.get(target);
    if (!t || t.dead || target === source || !this.combatants.has(source)) return false;
    let top = 0;
    for (const [e, v] of t.threat) if (e !== source) top = Math.max(top, v);
    t.threat.set(source, Math.max(t.threat.get(source) ?? 0, top + Math.max(0, extra)));
    t.fightAt = this.now();
    return true;
  }

  /**
   * Living targets of a relation in a shape, nearest first, as an attack of `attacker` would
   * find them (stealthed enemies are not found): a teleport behind the nearest enemy
   * (skills), and targeting (B5.5) later.
   */
  findTargets(
    attacker: EntityId,
    shape: HitShape,
    options: {
      origin?: Point;
      facing?: number;
      targets?: Strike['targets'];
      rewindMs?: number;
    } = {},
  ): Found[] {
    const at = this.standing(attacker);
    const space = this.world().spaceOf(attacker);
    if (!at || !space) return [];
    const search: Strike = {
      attacker,
      spaceId: space.id,
      source: 'search',
      weapon: this.weaponOf(attacker),
      kind: 'physical',
      percent: 0,
      bonuses: [],
      effects: [],
      targets: options.targets ?? 'enemy',
    };
    return this.targetsIn(
      search,
      shape,
      options.origin ?? at,
      options.facing ?? this.facing(attacker),
      Math.max(0, options.rewindMs ?? 0),
    );
  }

  /** Whether it is flinching from a hit or a push: input held, monster AI waits (B5.6). */
  flinching(entity: EntityId): boolean {
    const t = this.combatants.get(entity);
    return !!t && !t.dead && this.now() < t.flinchUntil;
  }

  /** Tells the map where a target stands and how long its flinch and blink still last. */
  private announceReaction(t: Combatant): void {
    const space = this.world().spaceOf(t.entity);
    const at = this.world().position(t.entity);
    if (!space || !at) return;
    const now = this.now();
    const left = (until: number) => Math.max(0, Math.round(Math.min(until - now, 2 ** 31)));
    this.ctx.protocol.broadcast(
      reactionMessage,
      {
        target: t.entity,
        x: at.x,
        y: at.y,
        flinchMs: left(t.flinchUntil),
        blinkMs: left(t.blinkUntil),
      },
      (conn) => conn.view?.spaceId === space.id,
    );
  }

  // ---------------------------------------------------------------- threat and state

  /**
   * Who an entity is angry at, most first: monster AI picks its target here (B5.6). While a
   * status taunts it (status-effects' `taunted` state, B5.4c), whoever gave that status comes
   * first, whatever the numbers.
   */
  threat(entity: EntityId): { entity: EntityId; threat: number }[] {
    const c = this.combatants.get(entity);
    if (!c) return [];
    const list = [...c.threat]
      .map(([e, threat]) => ({ entity: e, threat }))
      .sort((x, y) => y.threat - x.threat);
    if (list.length < 2 || !this.ctx.conditions.has(STATE)) return list;
    const taunting = new Set(
      list
        .filter((x) =>
          this.ctx.conditions.evaluate(
            { condition: STATE, params: { state: 'taunted', source: x.entity } },
            entity,
          ),
        )
        .map((x) => x.entity),
    );
    if (taunting.size === 0) return list;
    return [
      ...list.filter((x) => taunting.has(x.entity)),
      ...list.filter((x) => !taunting.has(x.entity)),
    ];
  }

  /**
   * A monster that gives up a fight (mobs' leash and reset, B5.6) forgets it: its threat
   * table and the damage each attacker did (the shares of loot and EXP) are cleared. Its HP,
   * and its place on others' tables, stay.
   */
  reset(entity: EntityId): void {
    const c = this.combatants.get(entity);
    if (!c) return;
    c.threat.clear();
    c.damageBy.clear();
  }

  /** Hit or was hit within the last `inCombatSeconds` (Review D11). */
  inCombat(entity: EntityId): boolean {
    const c = this.combatants.get(entity);
    return !!c && this.now() - c.fightAt < this.settings().inCombatSeconds * 1000;
  }

  /**
   * Heals `amount` spread over `overMs` (design 5.1: food and over-time potions, B6.3): one
   * part a second, the first a second from now, the parts adding up to the whole. Several
   * such heals run side by side. They stop when the target dies or leaves; HP already full
   * is not stored up.
   */
  healOver(target: EntityId, amount: number, overMs: number, source: EntityId | null = null): void {
    const t = this.combatants.get(target);
    if (!t || t.dead || !(amount > 0)) return;
    const parts = Math.max(1, Math.round(overMs / SPREAD_MS));
    let list = this.healing.get(target);
    if (!list) this.healing.set(target, (list = []));
    list.push({ amount, parts, given: 0, nextAt: this.now() + SPREAD_MS, source });
  }

  /** Gives the parts of spread heals that came due (a tick system). */
  stepHealing(): void {
    if (this.healing.size === 0) return;
    const now = this.now();
    for (const [entity, list] of this.healing) {
      const t = this.combatants.get(entity);
      if (!t || t.dead) {
        this.healing.delete(entity);
        continue;
      }
      for (let i = list.length - 1; i >= 0; i--) {
        const s = list[i]!;
        while (s.given < s.parts && s.nextAt <= now) {
          s.given++;
          // Each part is what the whole has reached so far, less what was given: no rounding lost.
          const part =
            Math.round((s.amount * s.given) / s.parts) -
            Math.round((s.amount * (s.given - 1)) / s.parts);
          this.heal(entity, part, s.source);
          s.nextAt += SPREAD_MS;
        }
        if (s.given >= s.parts) list.splice(i, 1);
      }
      if (list.length === 0) this.healing.delete(entity);
    }
  }

  /**
   * HP regeneration (design 5.2.4): each living, hurt player heals its `hp` resource's
   * regeneration stat, times the rest bonus while out of combat.
   */
  regenerate(): void {
    const stat = this.ctx.content.snapshot().get(resourceDefs, 'hp')?.regen_stat;
    if (!stat) return;
    for (const c of this.combatants.values()) {
      if (c.dead || c.characterId === undefined) continue;
      const amount = this.stat(c, stat) * (this.inCombat(c.entity) ? 1 : this.settings().restBonus);
      if (amount > 0) this.heal(c.entity, amount, null, { quiet: true });
    }
  }
}
