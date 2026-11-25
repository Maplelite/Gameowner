import {
  standardEvents,
  type Connection,
  type EffectContext,
  type EffectEntry,
  type EntityId,
  type ModuleContext,
  type StatBonus,
} from '@mmorpg/sdk';
import type { CharactersApi } from '@mmorpg/module-characters';
import {
  angleFrom,
  reach,
  type Aim,
  type AimRequest,
  type AttackSpec,
  type CombatApi,
  type HitShape,
  type Point,
} from '@mmorpg/module-combat';
import type { WorldApi } from '@mmorpg/module-core-world';
import {
  bindBonuses,
  bindEffects,
  castValues,
  needsTarget,
  transforms,
  type CastValues,
  type SkillDef,
} from './content.js';
import { animationFor } from './looks.js';
import {
  castEnded,
  castRefused,
  castReleased,
  castStarted,
  revivedNotice,
  chargeStageMessage,
  cooldownMessage,
  toggleMessage,
  triggeredMessage,
} from './messages.js';
import type { SkillSettings } from './settings.js';

export type CastRefusal =
  | 'unknown_skill'
  | 'passive'
  | 'not_learned'
  | 'not_a_combatant'
  | 'dead'
  | 'not_on_map'
  | 'blocked'
  | 'busy'
  | 'cooldown'
  | 'weapon'
  | 'resource'
  | 'hp'
  | 'cost'
  /** In a locked form, a skill it does not swap in (B5.4c). */
  | 'transformed'
  /** A teleport behind the target with no enemy in range (B5.4c). */
  | 'no_target'
  /** A skill for friends with nobody it can hit in reach (B5.5b). */
  | 'no_friend'
  /** A revive (B5.13): nobody fallen in range; the target is up (or already woke), not a friend, too far, on another map. */
  | 'no_fallen'
  | 'not_fallen'
  | 'not_ally'
  | 'far'
  | 'other_map';

export type CastResult =
  | { ok: true; /** Toggles: whether it is on now. */ on?: boolean }
  | { ok: false; reason: CastRefusal; params?: Record<string, string | number> };

export interface CastOptions {
  /** Radians; the caster's own facing when omitted. */
  facing?: number;
  /** Lag compensation for instant hits: combat's `rewindFor` of the client's tick. */
  rewindMs?: number;
  /** Monsters whose skill pool keeps its own cooldowns (mobs, design 2.24.1). */
  ignoreCooldown?: boolean;
  /**
   * A target the caster chose itself (a monster's AI, mobs B5.6): the cast goes to it as
   * to an aimed one, and aims are not asked.
   */
  target?: EntityId;
  /**
   * A ground spot the player picked (design 9.3 step 1, B5.5): a teleport goes there and a
   * ground zone is placed there, at most the skill's `distance` or `spawn.offset` from where
   * the caster stands when it lands (nearer along the same line when farther). Every skill
   * faces it, and no target is aimed at: the spot is where the player points.
   */
  at?: Point;
  /**
   * The fallen player a revive is for (`skills.cast-on`, B5.13): its entity. Without it a
   * revive goes to the nearest fallen friend in range. Other skills ignore it.
   */
  reviveTarget?: EntityId;
}

/** What a running cast or toggle reports. */
export interface CastInfo {
  skill: number;
  level: number;
  /** The first active frame has passed: nothing is given back any more. */
  released: boolean;
}

/** AttackSpec targets for each filter; `self` never attacks. */
const FILTERS = { enemy: 'enemy', ally: 'friendly', party: 'friendly', any: 'any' } as const;
/** Filters that help: aimed at the caster itself, their effects run on it (design 8.3). */
const HELPS = new Set(['ally', 'party']);
/** Pixels a caster may drift and still count as standing still. */
const STILL = 0.5;
/** How often expired cooldowns are forgotten, in ms of tick time. */
const SWEEP_MS = 10_000;

/**
 * Charges in use: `left` of `max`, the next one back at `nextAt` and then every
 * `rechargeMs`. Kept only while some are missing; `max` and `rechargeMs` are the level of
 * the last cast, so a read at another level never changes them.
 */
interface Charges {
  left: number;
  max: number;
  rechargeMs: number;
  nextAt: number;
}

interface Cooldowns {
  /** Skill -> the time it is ready again. */
  skills: Map<number, number>;
  groups: Map<string, number>;
  charges: Map<number, Charges>;
}

/** What `skills.cooldown` tells the caster about one skill. */
export interface CooldownState {
  skill: number;
  readyMs: number;
  charges: number;
  rechargeMs: number;
  group: string;
  groupMs: number;
}

/** What a cast costs; checked whole before anything is spent. */
interface Bill {
  resource: string;
  amount: number;
  hp: number;
  extra: EffectEntry[];
}

/**
 * A chain of forms in progress (B5.11): the skill the player presses (`base`), what it casts
 * now (`next`) at `level`, until when. The hotbar shows `next` in `base`'s slot.
 */
interface Chain {
  base: number;
  next: number;
  level: number;
  until: number;
  characterId: number | undefined;
}

interface Running {
  caster: EntityId;
  characterId: number | undefined;
  skill: SkillDef;
  level: number;
  /** The level's values; a charged skill's damage percent is set at its release. */
  values: CastValues;
  /** Cast times are scaled by attack speed (`attack_speed_scales`), 1 when not. */
  scale: number;
  /**
   * A charged skill being held (B5.4c): from `startAt`, released by the client or at
   * `maxAt`, never before `minAt` (the windup). Its frames are set at the release.
   */
  charge?: { startAt: number; minAt: number; maxAt: number; stage: number };
  /** The skill a charge stage swapped in is the cast; this is the one the player pressed (B5.11). */
  origin?: SkillDef;
  /**
   * A channel (B5.4c): a pulse every `pulseMs` until `untilAt`, while held. `held` goes off
   * at the release, when the cost cannot be paid or at its end: no pulse comes after.
   */
  channel?: { pulseMs: number; untilAt: number; held: boolean };
  /** Made by a trigger (B5.4c): one frame, at once, its hits set off no trigger. */
  triggered?: boolean;
  spaceId: string;
  at: { x: number; y: number };
  /**
   * Where a caster that may not move stands, taken on the first tick after the cast: input
   * sent before the cast is applied in that tick's movement step, which runs first.
   */
  still?: { x: number; y: number };
  /** The pushes the caster had taken when last looked at (combat's `knockbacks`). */
  knocks: { pushes: number; large: number };
  facing: number | undefined;
  rewindMs: number;
  /**
   * The target the cast goes to (design 8.3, through combat's aims; targeting chooses it,
   * B5.5), and where it stood when aimed (rewound as the first hit tests it). Undefined
   * without targeting or with nobody in reach: the cast goes along its facing.
   */
  target?: EntityId;
  aimedAt?: Point;
  /** The fallen player a revive wakes (B5.13), found at the cast and checked again at the frame. */
  revive?: EntityId;
  /** A ground spot the player picked; brought within reach where it is used. */
  ground?: Point;
  /** Times of the active frames; `next` is the first not yet run. */
  frames: number[];
  next: number;
  endsAt: number;
  /** From this time another cast may cut this one short. */
  cancelAt: number;
  bill: Bill;
  bonuses: StatBonus[];
}

interface Toggle {
  skill: SkillDef;
  level: number;
  characterId: number | undefined;
  /** Players pay the cost every interval; monsters and item casts do not. */
  pays: boolean;
  nextAt: number;
}

/**
 * A form (B5.4c): the transformation skill that made it, its level, until when it lasts,
 * and which skill casts which in it.
 */
interface Form {
  skill: SkillDef;
  level: number;
  characterId: number | undefined;
  startedAt: number;
  until: number;
  swaps: Map<number, number>;
  /** The skills it swaps in, castable by their own ids too. */
  swappedIn: Set<number>;
}

const NOTHING: Bill = { resource: 'mp', amount: 0, hp: 0, extra: [] };

/** The holder a toggle keeps its status under, so only it renews or removes that copy. */
const holderOf = (skillId: number) => `skills.toggle:${skillId}`;
/** The holder a form keeps its status under (B5.4c). */
const formHolder = (skillId: number) => `skills.transform:${skillId}`;
/** Pixels between a caster that teleports behind its target and the target. */
const BEHIND_GAP = 2;

const refuse = (
  reason: CastRefusal,
  params?: Record<string, string | number>,
): CastResult & { ok: false } => (params ? { ok: false, reason, params } : { ok: false, reason });

/**
 * The cast pipeline (design 9.3, 2.10.2): validates a cast, charges its costs, starts its
 * cooldown, times its windup and active frames, and at each frame asks combat to attack.
 * skills never writes HP: hits, heals and statuses all go through `combat.attack` and the
 * effect registry. Cooldowns, charges, casts and toggles live in memory on tick time.
 */
export class Casting {
  private readonly cooldowns = new Map<string, Cooldowns>();
  private readonly running = new Map<EntityId, Running>();
  private readonly toggles = new Map<EntityId, Map<number, Toggle>>();
  /**
   * Casts cut short after their release still hold the caster until their cancel window or
   * their end, as if they had run: cancelling never makes the next skill come sooner.
   */
  private readonly locks = new Map<EntityId, number>();
  /** Transformations (B5.4c), by entity. */
  private readonly forms = new Map<EntityId, Form>();
  private readonly chains = new Map<EntityId, Chain>();
  /** Told after each step, with the time: class bars follow it (B5.12). */
  afterStep: (time: number) => void = () => {};
  private time = 0;
  private nextSweepAt = 0;
  /** Told when a form starts or ends, so the owner's hotbar shows the swap (B5.4c). */
  formChanged: (entity: EntityId, characterId: number | undefined) => void = () => {};

  constructor(
    private readonly ctx: ModuleContext,
    private readonly settings: () => SkillSettings,
    private readonly skill: (id: number) => SkillDef | undefined,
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

  /** The server time casts run on: the tick's, so tests can step it. */
  now(): number {
    return this.time;
  }

  private characterOf(entity: EntityId): number | undefined {
    const world = this.world();
    return world.spaceOf(entity)?.world.get(entity, world.characters);
  }

  /** A player's cooldowns are the character's, so logging out does not reset them. */
  private ownerKey(entity: EntityId, characterId: number | undefined): string {
    return characterId === undefined ? `e:${entity}` : `c:${characterId}`;
  }

  // ---------------------------------------------------------------- casting

  /** A player casts a skill they learned to `level` (0: not learned), paying its costs. */
  castFor(
    characterId: number,
    skillId: number,
    level: number,
    options: CastOptions = {},
  ): CastResult {
    const entity = this.combat().entityOf(characterId);
    if (entity === undefined) return refuse('not_a_combatant');
    return this.begin(entity, characterId, skillId, level, true, options);
  }

  /**
   * Any combatant casts a skill at a level, free (design 9.8, 2.10.3): monsters, bosses,
   * summons and item skills. No MP, no learned row and no connection are needed.
   */
  castAs(entity: EntityId, skillId: number, level: number, options: CastOptions = {}): CastResult {
    return this.begin(entity, this.characterOf(entity), skillId, level, false, options);
  }

  private begin(
    caster: EntityId,
    characterId: number | undefined,
    skillId: number,
    level: number,
    pays: boolean,
    options: CastOptions,
  ): CastResult {
    // In a form (B5.4c) a swapped skill casts its replacement, at the form's level.
    const form = this.forms.get(caster);
    // A toggle that is on still goes off in a locked form (below), so its drain can stop.
    if (form && skillId !== form.skill.id && !this.isOn(caster, skillId)) {
      const swapped = form.swaps.get(skillId) ?? (form.swappedIn.has(skillId) ? skillId : 0);
      if (swapped !== 0) {
        skillId = swapped;
        level = Math.min(form.level, this.skill(swapped)?.max_level ?? form.level);
      } else if (form.skill.transform.locked) return refuse('transformed');
    }
    // A chain of forms (B5.11): inside its window the pressed skill casts its next form, at
    // the level it was pressed at; the next form can also be cast by its own id.
    const chain = characterId === undefined ? undefined : this.chains.get(caster);
    let chainBase = skillId;
    if (chain && (skillId === chain.base || skillId === chain.next) && this.now() <= chain.until) {
      chainBase = chain.base;
      skillId = chain.next;
      level = Math.min(chain.level, this.skill(chain.next)?.max_level ?? chain.level);
    }
    const skill = this.skill(skillId);
    if (!skill) return refuse('unknown_skill', { skill: skillId });
    if (skill.category === 'passive') return refuse('passive');
    if (level <= 0) return refuse('not_learned');
    const combat = this.combat();
    const health = combat.health(caster);
    if (!health) return refuse('not_a_combatant');
    if (health.dead) return refuse('dead');
    const world = this.world();
    const space = world.spaceOf(caster);
    const at = world.position(caster);
    if (!space || !at) return refuse('not_on_map');
    // A toggle that is on goes off whatever else is happening; so does a form (B5.4c).
    if (skill.category === 'toggle' && this.isOn(caster, skillId)) {
      this.toggleOff(caster, skillId);
      return { ok: true, on: false };
    }
    if (form?.skill.id === skillId) {
      this.endForm(caster);
      return { ok: true, on: false };
    }
    if (this.blocked(caster)) return refuse('blocked');
    const now = this.now();
    const current = this.running.get(caster);
    if (current) {
      // A cast whose time is up ends first; one still running holds until its cancel window.
      this.advance(current, now);
      const still = this.running.get(caster);
      if (still && now < still.cancelAt) return refuse('busy');
    }
    const lock = this.locks.get(caster);
    if (lock !== undefined && now < lock) return refuse('busy');
    this.locks.delete(caster);
    const values = castValues(skill, level);
    const owner = this.ownerKey(caster, characterId);
    // A free cast (B5.11b): this cast costs no MP and ignores shared waits, and uses the
    // status that gave it up once it is paid. A trigger's cast ignores cooldowns: no.
    const free = !options.ignoreCooldown && this.freeCast(caster);
    if (!options.ignoreCooldown) {
      const wait = this.waitFor(owner, skill, values, now, free);
      if (wait > 0) return refuse('cooldown', { ms: Math.ceil(wait) });
    }
    if (skill.casting.weapons.length > 0) {
      const weapon = combat.weaponOf(caster).key;
      if (!skill.casting.weapons.includes(weapon)) return refuse('weapon');
    }
    // A ground spot the player picked faces the cast to it, and no target is aimed at;
    // else the chosen target, or one picked for it (B5.5).
    const spot = options.at;
    const ground =
      spot && Number.isFinite(spot.x) && Number.isFinite(spot.y)
        ? { x: spot.x, y: spot.y }
        : undefined;
    if (ground && options.facing === undefined) {
      options = { ...options, facing: angleFrom(at, ground, combat.facingOf(caster)) };
    }
    // A revive (B5.13) needs a fallen friend in range before anything is spent.
    let revive: EntityId | undefined;
    if (values.revivePercent > 0) {
      const found = this.fallen(caster, values, options.reviveTarget);
      if (!found.ok) return found;
      revive = found.entity;
    }
    const aim =
      ground || revive !== undefined
        ? undefined
        : options.target !== undefined
          ? this.chosen(options.target)
          : this.aimOf(caster, skill, values, options);
    // No target, no cast (B5.5b): a skill that needs one is refused before MP, items and
    // cooldown, as too far when the chosen target is out of its reach.
    if (!aim && !ground && revive === undefined && options.target === undefined) {
      const request =
        needsTarget(skill) || skill.targeting.filter === 'ally'
          ? this.aimRequest(skill, values, options)
          : undefined;
      const missing = request && this.combat().aims.missing(caster, request);
      if (missing) {
        this.combat().aims.settle(caster);
        const friends = skill.targeting.filter === 'ally';
        return refuse(missing === 'too_far' ? 'far' : friends ? 'no_friend' : 'no_target');
      }
    }
    // A teleport behind the target needs one in range (design 9.3: the target is in range).
    if (this.behindTarget(skill) && !aim && !this.nearestEnemy(caster, skill, values, options)) {
      return refuse('no_target');
    }
    const effectContext = this.effectContext(caster, characterId, space.id);
    let bill = NOTHING;
    if (pays && characterId !== undefined) {
      const billed = this.bill(caster, characterId, skill, values, effectContext, free);
      if (!billed.ok) return billed;
      bill = billed.bill;
    }
    // Every cost is met: the enemy picked is now the target, a friend out of reach dropped.
    this.combat().aims.settle(caster);
    // A class bar the damage reads (B5.12) is read before the cast spends it.
    const barPoints = this.barPoints(characterId, skill, values, bill);
    // Every check passed: pay, cut a cast in its cancel window short, start the cooldown.
    const paid = this.pay(caster, characterId, bill, effectContext);
    if (!paid.ok) return paid;
    const bonuses = paid.bonuses;
    if (free) this.useFreeCast(effectContext);
    const cut = this.running.get(caster);
    if (cut) this.finish(cut, this.pending(cut));
    if (!options.ignoreCooldown) this.startCooldown(owner, skill, values, now);
    this.ctx.events.emit(standardEvents.skillCastStarted, {
      caster,
      skillId,
      level,
      spaceId: space.id,
    });

    if (skill.category === 'toggle') {
      this.announceStart(caster, space.id, at, skill, level, options.facing, 0, 0);
      this.toggleOn(caster, characterId, skill, level, pays, now);
      this.sendCooldown(caster, owner, skill, values);
      this.endEvent(caster, skillId, false, space.id, at);
      return { ok: true, on: true };
    }

    // combat's attack time: the weapon type's speed with attack speed buffs (B5.1b).
    const scale = skill.casting.attack_speed_scales
      ? combat.attackTime(caster) / this.settings().baseAttackMs
      : 1;
    const release = now + values.windupMs * scale;
    const active = (skill.casting.active_ms.length ? skill.casting.active_ms : [0])
      .map((ms) => ms * scale)
      .sort((a, b) => a - b);
    const lastMs = active[active.length - 1]!;
    // A charged skill (B5.4c) is held from now: its frames come at its release, and the
    // windup is the least hold. A channel pulses from the release while held.
    const charged = values.chargeMs > 0;
    const channelled = !charged && values.pulseMs > 0;
    const maxHold = Math.max(values.chargeMs, values.windupMs * scale);
    const frames = charged ? [] : channelled ? [release] : active.map((ms) => release + ms);
    const last = charged
      ? now + maxHold + lastMs
      : channelled
        ? release + values.channelMs
        : frames.at(-1)!;
    const run: Running = {
      caster,
      characterId,
      skill,
      level,
      values:
        barPoints > 0
          ? { ...values, damagePercent: values.damagePercent + barPoints * values.barPercent }
          : values,
      scale,
      ...(charged
        ? { charge: { startAt: now, minAt: release, maxAt: now + maxHold, stage: 0 } }
        : {}),
      ...(channelled
        ? {
            channel: {
              pulseMs: Math.max(1, values.pulseMs * scale),
              untilAt: release + values.channelMs,
              held: true,
            },
          }
        : {}),
      spaceId: space.id,
      at: { x: at.x, y: at.y },
      knocks: this.combat().knockbacks(caster),
      facing: options.facing,
      rewindMs: Math.max(0, options.rewindMs ?? 0),
      ...(aim ? { target: aim.entity, aimedAt: aim.at } : {}),
      ...(revive === undefined ? {} : { revive }),
      ...(ground ? { ground } : {}),
      frames,
      next: 0,
      endsAt: charged ? Infinity : last + values.recoveryMs * scale,
      cancelAt:
        skill.casting.cancel_ms === undefined ? Infinity : now + skill.casting.cancel_ms * scale,
      bill,
      bonuses,
    };
    this.running.set(caster, run);
    this.followOn(run, chainBase, chain !== undefined && skillId === chain.next, level);
    // Nearby clients draw the windup the way the cast aims: at its target or the spot.
    this.announceStart(
      caster,
      space.id,
      at,
      skill,
      level,
      this.aimPoint(run) ? this.facingOf(run) : options.facing,
      charged ? maxHold : release - now,
      last - now,
    );
    this.sendCooldown(caster, owner, skill, values);
    // An instant skill hits now, not on the next tick, where the client saw its targets.
    this.advance(run, now);
    // Later frames hit targets where they are then: lag compensation is for the click.
    run.rewindMs = 0;
    return { ok: true };
  }

  /**
   * A cast starts or continues a chain of forms (B5.11). A skill with a next form opens the
   * window for it, from the end of the cast; the last form of a chain closes it. A skill
   * with none, cast between, leaves a chain that is running alone until its window ends.
   */
  private followOn(run: Running, base: number, continued: boolean, level: number): void {
    const { skill, caster } = run;
    if (skill.category === 'toggle' || run.characterId === undefined) return;
    const next = skill.follow.skill > 0 ? this.skill(skill.follow.skill) : undefined;
    if (next) {
      const end = Number.isFinite(run.endsAt)
        ? run.endsAt
        : (run.charge?.maxAt ?? this.now()) + run.values.recoveryMs * run.scale;
      this.chains.set(caster, {
        base,
        next: next.id,
        level,
        until: end + skill.follow.window_ms,
        characterId: run.characterId,
      });
      this.formChanged(caster, run.characterId);
    } else if (continued) this.endChain(caster);
  }

  /** Ends an entity's chain of forms: its bar shows the first skill again. */
  endChain(entity: EntityId): boolean {
    const chain = this.chains.get(entity);
    if (!chain) return false;
    this.chains.delete(entity);
    this.formChanged(entity, chain.characterId);
    return true;
  }

  /** The skill a chain of forms casts next from an entity's first skill (B5.11). */
  chainOf(entity: EntityId): { base: number; next: number; remainingMs: number } | undefined {
    const chain = this.chains.get(entity);
    return (
      chain && {
        base: chain.base,
        next: chain.next,
        remainingMs: Math.max(0, chain.until - this.now()),
      }
    );
  }

  /**
   * The points of the class bar a skill's damage reads (B5.12), at the cast: the bar's value
   * before the cast spends from it, or all of what a `cost.all` spent.
   */
  private barPoints(
    characterId: number | undefined,
    skill: SkillDef,
    v: CastValues,
    bill: Bill,
  ): number {
    if (characterId === undefined || v.barPercent === 0) return 0;
    const resource = skill.damage.bar.resource || skill.cost.resource;
    if (skill.cost.all && resource === bill.resource) return bill.amount;
    const stats = this.characters().stats;
    try {
      return stats.has(characterId, resource) ? stats.resource(characterId, resource).value : 0;
    } catch {
      return 0;
    }
  }

  /** Whether a status stops the entity casting (stun, silence); without status-effects nothing does. */
  private blocked(entity: EntityId): boolean {
    return (
      this.ctx.conditions.has('status-effects.blocked') &&
      this.ctx.conditions.evaluate(
        { condition: 'status-effects.blocked', params: { action: 'cast' } },
        entity,
      )
    );
  }

  private effectContext(
    caster: EntityId,
    characterId: number | undefined,
    spaceId: string,
  ): EffectContext {
    return {
      source: caster,
      target: caster,
      spaceId,
      data: characterId === undefined ? {} : { characterId },
    };
  }

  /** Whether a status puts the entity in the state `free_cast`; without status-effects none does. */
  private freeCast(entity: EntityId): boolean {
    return (
      this.ctx.conditions.has('status-effects.state') &&
      this.ctx.conditions.evaluate(
        { condition: 'status-effects.state', params: { state: 'free_cast' } },
        entity,
      )
    );
  }

  /** The free cast is spent: one status in the state ends (the oldest). */
  private useFreeCast(effectContext: EffectContext): void {
    void this.ctx.effects
      .run([{ type: 'status-effects.end-state', params: { state: 'free_cast' } }], effectContext)
      .catch((err: unknown) =>
        this.ctx.log.error('ending the free cast failed', { err: String(err) }),
      );
  }

  /**
   * The cast's costs, checked whole: nothing is spent when any part is short. A free cast
   * (B5.11b) asks no MP; every other cost, a class bar included, is paid as before.
   */
  private bill(
    caster: EntityId,
    characterId: number,
    skill: SkillDef,
    v: CastValues,
    effectContext: EffectContext,
    free = false,
  ): { ok: true; bill: Bill } | (CastResult & { ok: false }) {
    const resource = skill.cost.resource;
    let amount = 0;
    const noMp = free && resource === 'mp';
    if (skill.cost.all) {
      // The whole of a class bar (B5.12): at least `mp` of it, and something.
      const stats = this.characters().stats;
      let value = 0;
      try {
        value = stats.has(characterId, resource) ? stats.resource(characterId, resource).value : 0;
      } catch {
        return refuse('resource', { resource });
      }
      if (value <= 0 || value < v.mp) return refuse('resource', { resource });
      amount = value;
    } else if (!noMp && (v.mp > 0 || v.mpPercent > 0)) {
      let r: { value: number; max: number };
      try {
        r = this.characters().stats.resource(characterId, resource);
      } catch {
        return refuse('resource', { resource });
      }
      amount = Math.ceil(v.mp + (r.max * v.mpPercent) / 100);
      if (r.value < amount) return refuse('resource', { resource });
    }
    let hp = 0;
    if (v.hp > 0 || v.hpPercent > 0) {
      const h = this.combat().health(caster)!;
      hp = Math.ceil(v.hp + (h.max * v.hpPercent) / 100);
      // combat refuses an HP cost that would kill.
      if (h.hp <= hp) return refuse('hp');
    }
    const extra: EffectEntry[] = bindEffects(skill.cost.extra, v.row);
    if (v.ammo > 0 && this.ctx.effects.hasCost('ammo')) {
      const ammo = this.combat().weaponOf(caster).ammo;
      if (ammo) extra.push({ type: 'ammo', params: { ammo, amount: v.ammo } });
    }
    if (extra.length > 0) {
      const check = this.ctx.effects.checkCosts(extra, effectContext);
      if (!check.ok) return refuse('cost', { reason: check.reason });
    }
    return { ok: true, bill: { resource, amount, hp, extra } };
  }

  /** Spends a checked bill: the resource, HP through combat, then registry costs. */
  private pay(
    caster: EntityId,
    characterId: number | undefined,
    bill: Bill,
    effectContext: EffectContext,
  ): { ok: true; bonuses: StatBonus[] } | (CastResult & { ok: false }) {
    if (characterId === undefined) return { ok: true, bonuses: [] };
    const stats = this.characters().stats;
    const short = refuse('resource', { resource: bill.resource });
    try {
      if (bill.amount > 0 && !stats.spend(characterId, bill.resource, bill.amount)) return short;
    } catch {
      return short;
    }
    if (bill.hp > 0 && !this.combat().spendHp(caster, bill.hp)) {
      if (bill.amount > 0) this.restore(characterId, bill.resource, bill.amount);
      return refuse('hp');
    }
    const bonuses =
      bill.extra.length > 0 ? this.ctx.effects.commitCosts(bill.extra, effectContext) : [];
    return { ok: true, bonuses };
  }

  private restore(characterId: number, resource: string, amount: number): void {
    try {
      this.characters().stats.restore(characterId, resource, amount);
    } catch {
      // Logged out meanwhile: nothing to give back to.
    }
  }

  // ---------------------------------------------------------------- frames and ends

  /**
   * Runs the active frames that are due, and ends the cast when its time is up. A charged
   * skill held to its longest releases by itself; a channel pays for each pulse after the
   * first and ends when it cannot.
   */
  private advance(run: Running, time: number): void {
    if (run.charge) {
      if (time < run.charge.maxAt) return;
      this.releaseCharge(run, run.charge.maxAt);
    }
    while (run.next < run.frames.length && run.frames[run.next]! <= time) {
      const at = run.frames[run.next]!;
      if (run.channel && run.next > 0 && !this.payPulse(run)) {
        this.stopChannel(run, at);
        break;
      }
      run.next++;
      this.strike(run);
      // The frame ended the cast (the caster died to a reflected hit).
      if (this.running.get(run.caster) !== run) return;
      if (run.channel) this.nextPulse(run, at);
    }
    if (run.next >= run.frames.length && time >= run.endsAt) this.finish(run, false);
  }

  /**
   * A charged skill lets go (B5.4c): at `at`, or when its windup ends if that is later. Its
   * damage percent grows with the time held, up to `charge_bonus` more at `charge_ms`.
   */
  private releaseCharge(run: Running, at: number): void {
    const charge = run.charge!;
    const release = Math.max(at, charge.minAt);
    const v = run.values;
    const held = release - charge.startAt;
    const share = v.chargeMs > 0 ? Math.min(1, held / v.chargeMs) : 1;
    run.values = { ...v, damagePercent: v.damagePercent + v.chargeBonus * share };
    // The highest stage the hold reached (B5.11); one with a skill casts that skill instead.
    const stages = run.skill.charge.stages;
    let stage = 0;
    for (const [i, st] of stages.entries()) if (held >= st.ms) stage = i + 1;
    const lent = stage > 0 ? this.skill(stages[stage - 1]!.skill) : undefined;
    const pressed = run.skill;
    if (lent) {
      run.origin = pressed;
      run.skill = lent;
      run.level = Math.min(run.level, lent.max_level);
      const staged = castValues(lent, run.level);
      run.values = {
        ...staged,
        damagePercent: staged.damagePercent + (run.values.damagePercent - v.damagePercent),
      };
    }
    const now = run.values;
    run.frames = (run.skill.casting.active_ms.length ? run.skill.casting.active_ms : [0])
      .map((ms) => release + ms * run.scale)
      .sort((a, b) => a - b);
    run.endsAt = run.frames.at(-1)! + now.recoveryMs * run.scale;
    delete run.charge;
    const weapon = this.animation(run.caster, run.skill);
    this.ctx.protocol.broadcast(
      castReleased,
      {
        caster: run.caster,
        skill: pressed.id,
        heldMs: Math.round(held),
        stage,
        animation: weapon,
      },
      this.nearby(run.caster, run.spaceId, run.at),
    );
  }

  /** A held charge that reached its next stage tells its owner (B5.11), once for each stage. */
  private charging(now: number): void {
    for (const run of this.running.values()) {
      const charge = run.charge;
      const stages = run.skill.charge.stages;
      if (!charge || stages.length === 0 || run.triggered) continue;
      const held = Math.min(now, charge.maxAt) - charge.startAt;
      let reached = 0;
      for (const [i, st] of stages.entries()) if (held >= st.ms) reached = i + 1;
      if (reached > charge.stage) {
        charge.stage = reached;
        this.own(run.caster)?.send(chargeStageMessage, {
          skill: run.skill.id,
          stage: reached,
          stages: stages.length,
        });
      }
    }
  }

  /** The channel's next pulse, if it is still held and has time left. */
  private nextPulse(run: Running, at: number): void {
    const c = run.channel!;
    const next = at + c.pulseMs;
    if (c.held && next <= c.untilAt) run.frames.push(next);
    else this.stopChannel(run, at);
  }

  /** No pulse after this: the channel recovers from `at` and ends (not cancelled). */
  private stopChannel(run: Running, at: number): void {
    run.channel!.held = false;
    run.frames.length = run.next;
    run.endsAt = Math.max(at, run.frames.at(-1) ?? at) + run.values.recoveryMs * run.scale;
  }

  /** A pulse after a channel's first pays the skill's cost again. */
  private payPulse(run: Running): boolean {
    if (run.characterId === undefined || run.bill === NOTHING) return true;
    const ctx = this.effectContext(run.caster, run.characterId, run.spaceId);
    const billed = this.bill(run.caster, run.characterId, run.skill, run.values, ctx);
    return billed.ok && this.pay(run.caster, run.characterId, billed.bill, ctx).ok;
  }

  /**
   * The client let go of a charged or channelled skill (B5.4c, `skills.release`): a charge
   * fires now (or when its windup ends), a channel makes no more pulses. The server's own
   * clock decides how long it was held. False when the entity holds no such cast.
   */
  release(
    entity: EntityId,
    skillId: number,
    options: { facing?: number; rewindMs?: number } = {},
  ): boolean {
    const run = this.running.get(entity);
    if (!run || (run.origin ?? run.skill).id !== skillId || run.triggered) return false;
    const now = this.now();
    if (run.charge) {
      if (options.facing !== undefined) run.facing = options.facing;
      run.rewindMs = Math.max(0, options.rewindMs ?? 0);
      this.releaseCharge(run, now);
      this.advance(run, now);
      run.rewindMs = 0;
      return true;
    }
    if (!run.channel?.held) return false;
    if (run.next === 0) {
      // Let go in the windup: the first pulse still comes, and no other.
      run.channel.held = false;
      run.endsAt = run.frames[0]! + run.values.recoveryMs * run.scale;
    } else this.stopChannel(run, now);
    this.advance(run, now);
    return true;
  }

  /**
   * One active frame: a form taken (the first frame of a transformation), the caster moved
   * (a dash or a teleport), then an attack through combat, or the effects on the caster for
   * `self`.
   */
  private strike(run: Running): void {
    const { skill, values: v } = run;
    const effects = bindEffects(skill.effects, v.row);
    if (run.revive !== undefined) {
      this.wake(run, effects);
      return;
    }
    if (transforms(skill) && run.next === 1 && !run.triggered) this.startForm(run);
    const moved = this.moveCaster(run);
    if (moved === false) return;
    // An instant heal or buff aimed at the caster itself (nobody else in reach, design
    // 8.3); a zone or a projectile still goes out (a zone on the caster).
    const onSelf =
      run.target === run.caster &&
      HELPS.has(skill.targeting.filter) &&
      skill.spawn.kind === 'instant';
    // A party skill (B5.5b) is an instant buff or heal on the caster and on the members of
    // its real party within its distance of the caster, and on nobody else.
    const party = skill.targeting.filter === 'party' && skill.spawn.kind === 'instant';
    if (skill.targeting.filter === 'self' || onSelf || party) {
      if (effects.length === 0) return;
      // Effects on the caster learn the skill, its level and a picked ground spot within the
      // skill's range (a turret placed there, B5.8).
      const spot = this.spotFor(run);
      for (const target of party ? this.partyReached(run) : [run.caster]) {
        void this.ctx.effects
          .run(effects, {
            ...this.effectContext(run.caster, run.characterId, run.spaceId),
            target,
            data: {
              ...this.dataOf(run.characterId),
              skill: skill.id,
              level: run.level,
              ...this.powerData(run),
              ...(spot ? { at: spot } : {}),
              ...(run.triggered ? { triggered: true } : {}),
            },
          })
          .catch((err: unknown) =>
            this.ctx.log.error('skill effect failed', { skill: skill.id, err: String(err) }),
          );
      }
      return;
    }
    const spec = this.attackSpec(run, effects);
    if (moved) Object.assign(spec, moved);
    const result = this.combat().attack(run.caster, spec);
    if (!result.ok) {
      this.ctx.log.debug('skill attack refused', { skill: skill.id, reason: result.reason });
    }
  }

  /**
   * Whom a party skill reaches (B5.5b): the caster, and the members of its real party (the
   * `party` group, which the parties module provides) standing on its map within the skill's
   * distance of it. With no party, or no parties module, the caster alone.
   */
  private partyReached(run: Running): EntityId[] {
    const { caster, characterId } = run;
    const out = [caster];
    const near: { entity: EntityId; distance: number }[] = [];
    const group =
      characterId === undefined ? undefined : this.characters().groups.of(characterId, 'party');
    if (!group) return out;
    const world = this.world();
    const from = world.position(caster);
    if (!from) return out;
    const reach = this.reachOf(run.skill, run.values);
    for (const member of group.members) {
      const entity = this.combat().entityOf(member);
      if (entity === undefined || entity === caster) continue;
      const health = this.combat().health(entity);
      const at = world.position(entity);
      if (!health || health.dead || !at || world.spaceOf(entity)?.id !== run.spaceId) continue;
      const distance = Math.hypot(at.x - from.x, at.y - from.y);
      if (distance <= reach) near.push({ entity, distance });
    }
    // At most `max_targets` people, the caster first, then the nearest members.
    near.sort((a, b) => a.distance - b.distance);
    for (const n of near.slice(0, Math.max(0, run.values.maxTargets - 1))) out.push(n.entity);
    return out;
  }

  /**
   * What a skill's effects learn about it (B5.13): its level and the stats its heals and
   * ticks grow with, for `combat.power` and status-effects' tick formulas.
   */
  private powerData(run: Running): Record<string, unknown> {
    const { power } = run.skill;
    return {
      skillLevel: run.level,
      ...(power.heal_stat ? { healStat: power.heal_stat } : {}),
      ...(power.tick_stat ? { tickStat: power.tick_stat } : {}),
    };
  }

  /**
   * Why a fallen player cannot be woken by this caster, or nothing (B5.13): it must be known
   * to combat, on the caster's map, a friend, down (a dead player who has not woken up) and
   * within `reach` pixels.
   */
  private canWake(
    caster: EntityId,
    target: EntityId,
    reach: number,
  ): { ok: true } | (CastResult & { ok: false }) {
    const combat = this.combat();
    const world = this.world();
    const health = combat.health(target);
    if (!health || target === caster) return refuse('not_fallen');
    const space = world.spaceOf(target);
    if (!space || space.id !== world.spaceOf(caster)?.id) return refuse('other_map');
    const mine = combat.actorOf(caster);
    const theirs = combat.actorOf(target);
    if (!mine || !theirs || this.characters().relations.get(mine, theirs) !== 'friendly') {
      return refuse('not_ally');
    }
    if (!health.dead || this.characterOf(target) === undefined) return refuse('not_fallen');
    const from = world.position(caster);
    const at = world.position(target);
    if (!from || !at || Math.hypot(at.x - from.x, at.y - from.y) > reach) return refuse('far');
    return { ok: true };
  }

  /** The fallen friend a revive goes to: the one named, else the nearest within reach. */
  private fallen(
    caster: EntityId,
    v: CastValues,
    named: EntityId | undefined,
  ): { ok: true; entity: EntityId } | (CastResult & { ok: false }) {
    if (named !== undefined) {
      const ok = this.canWake(caster, named, v.range);
      return ok.ok ? { ok: true, entity: named } : ok;
    }
    const world = this.world();
    const space = world.spaceOf(caster);
    const from = world.position(caster);
    if (!space || !from) return refuse('not_on_map');
    let best: EntityId | undefined;
    let nearest = Infinity;
    for (const other of this.ctx.interest.near(space.id, from, v.range)) {
      if (!this.canWake(caster, other, v.range).ok) continue;
      const at = world.position(other)!;
      const d = Math.hypot(at.x - from.x, at.y - from.y);
      if (d < nearest) [best, nearest] = [other, d];
    }
    return best === undefined ? refuse('no_fallen') : { ok: true, entity: best };
  }

  /**
   * A revive's active frame (B5.13): checks the ally again (it may have woken up, left or
   * been out of reach by now), wakes it where it lies with the share of HP, cancelling the
   * respawn wait (characters' `deaths.revive`), runs the skill's other effects on it and
   * tells both players. Costs paid at the cast stay paid when the frame is refused.
   */
  private wake(run: Running, effects: EffectEntry[]): void {
    const { skill, caster } = run;
    const target = run.revive!;
    const id = this.characterOf(target);
    const again = this.canWake(caster, target, run.values.range);
    const refused = again.ok ? undefined : again;
    if (
      refused ||
      id === undefined ||
      !this.characters().deaths.revive(id, run.values.revivePercent, 'here')
    ) {
      const reason = refused && !refused.ok ? refused.reason : 'not_fallen';
      this.own(caster)?.send(castRefused, {
        skill: skill.id,
        messageKey: `skills.error.${reason}`,
        params: [],
        ms: 0,
      });
      return;
    }
    if (effects.length > 0) {
      void this.ctx.effects
        .run(effects, {
          source: caster,
          target,
          spaceId: run.spaceId,
          data: {
            ...this.dataOf(run.characterId),
            skill: skill.id,
            level: run.level,
            ...this.powerData(run),
            revived: true,
          },
        })
        .catch((err: unknown) =>
          this.ctx.log.error('skill effect failed', { skill: skill.id, err: String(err) }),
        );
    }
    const tell = (to: EntityId, who: number | undefined, role: number) => {
      const conn = this.own(to);
      if (!conn || who === undefined) return;
      void this.characters()
        .service.get(who)
        .then((c) =>
          conn.send(revivedNotice, {
            skill: skill.id,
            skillName: skill.name,
            role,
            name: c?.name ?? '',
          }),
        )
        .catch(() => undefined);
    };
    tell(caster, id, 0);
    tell(target, run.characterId, 1);
  }

  private dataOf(characterId: number | undefined): Record<string, unknown> {
    return characterId === undefined ? {} : { characterId };
  }

  /**
   * The way a cast faces: towards its target or the picked spot (B5.5), else the way it was
   * cast, else the caster's own facing.
   */
  private facingOf(run: Running): number {
    const own = run.facing ?? this.combat().facingOf(run.caster);
    const to = this.aimPoint(run);
    const from = to && this.world().position(run.caster);
    return from && to ? angleFrom(from, to, own) : own;
  }

  /** Where the cast aims now: its target where it stands, or the picked ground spot. */
  private aimPoint(run: Running): Point | undefined {
    return this.targetAt(run) ?? run.ground;
  }

  /**
   * Where a ground zone goes: the picked spot within its `offset` of the caster, else its
   * target, or the caster itself when it is the target; undefined: `offset` ahead.
   */
  private zoneAt(run: Running): Point | undefined {
    const at = this.world().position(run.caster);
    if (!at) return undefined;
    if (run.ground) return this.groundOf(run.skill, run.values, at, run.ground);
    if (run.target === run.caster) return { x: at.x, y: at.y };
    return this.targetAt(run);
  }

  /**
   * Where the cast's target is: where it stood when aimed while the first hit is rewound,
   * else where it is now; undefined once it died, left the caster's map, or is the caster.
   */
  private targetAt(run: Running): Point | undefined {
    const target = run.target;
    if (target === undefined || target === run.caster) return undefined;
    const world = this.world();
    const health = this.combat().health(target);
    if (!health || health.dead || world.spaceOf(target)?.id !== run.spaceId) return undefined;
    if (run.rewindMs > 0 && run.aimedAt) return run.aimedAt;
    const p = world.position(target);
    return p ? { x: p.x, y: p.y } : undefined;
  }

  /**
   * The target a cast goes to (design 8.3), asked of combat's aims, which targeting answers
   * (Review D37): the chosen one when it fits and is in reach, else one picked for it.
   * Undefined without targeting, for `self` skills, or with nobody in reach.
   */
  private aimOf(
    caster: EntityId,
    skill: SkillDef,
    v: CastValues,
    options: { facing?: number; rewindMs?: number },
  ): Aim | undefined {
    const request = this.aimRequest(skill, v, options);
    return request && this.combat().aims.resolve(caster, request);
  }

  /** What a cast asks combat's aims, or undefined when it is never aimed. */
  private aimRequest(
    skill: SkillDef,
    v: CastValues,
    options: { facing?: number; rewindMs?: number },
  ): AimRequest | undefined {
    const filter = skill.targeting.filter;
    const aims = this.combat().aims;
    if (!aims.active || (filter === 'self' && !this.behindTarget(skill))) return undefined;
    // An instant party skill reaches the party around the caster, whoever is selected
    // (B5.5b); a zone or a projectile of one is aimed like a skill for a friend.
    if (filter === 'party' && skill.spawn.kind === 'instant') return undefined;
    // A dash goes where the player points: never turned to a target (the player walks); a
    // toggle only puts its status on its caster.
    if (skill.movement.kind === 'dash' || skill.category === 'toggle') return undefined;
    return {
      filter: filter === 'self' || this.behindTarget(skill) ? 'enemy' : filter,
      range: this.reachOf(skill, v),
      rewindMs: Math.max(0, options.rewindMs ?? 0),
      // A cast refused for its cost leaves the selection as it was (settled below).
      defer: true,
      // A projectile never hits its own caster, so it goes to a friend or to nobody.
      ...(skill.targeting.can_target_self === false || skill.spawn.kind === 'projectile'
        ? { self: false }
        : {}),
      ...(options.facing === undefined ? {} : { facing: options.facing }),
    };
  }

  /** A target its caster chose itself, where it stands now; undefined off every map. */
  private chosen(target: EntityId): Aim | undefined {
    const p = this.world().position(target);
    return p ? { entity: target, at: { x: p.x, y: p.y } } : undefined;
  }

  /** How far from its caster a skill reaches: where a target may stand to be aimed at. */
  private reachOf(skill: SkillDef, v: CastValues): number {
    const shape = reach(this.shapeOf(skill, v));
    if (skill.spawn.kind === 'projectile') return v.range;
    if (skill.spawn.kind === 'zone') return skill.spawn.offset + shape;
    if (skill.movement.kind === 'teleport' && !skill.movement.behind_target) {
      return Math.max(v.distance, shape);
    }
    return shape;
  }

  /**
   * A picked ground spot brought within reach of `from`, where the caster stands as the
   * frame lands (B5.5; the server never takes the client's word for a place, and walking
   * in the windup stretches nothing): a teleport goes at most its `distance`, a ground zone
   * is placed at most its `offset` away, along the same line. Undefined for other skills.
   */
  private groundOf(skill: SkillDef, v: CastValues, from: Point, to: Point): Point | undefined {
    const teleport = skill.movement.kind === 'teleport' && !skill.movement.behind_target;
    const max = teleport ? v.distance : skill.spawn.kind === 'zone' ? skill.spawn.offset : 0;
    if (!(max > 0)) return undefined;
    const length = Math.hypot(to.x - from.x, to.y - from.y);
    const k = length > max ? max / length : 1;
    return { x: from.x + (to.x - from.x) * k, y: from.y + (to.y - from.y) * k };
  }

  /**
   * A picked ground spot for a skill's effects on its caster, brought within the skill's
   * `range` of where the caster stands; undefined with no spot or no range.
   */
  private spotFor(run: Running): Point | undefined {
    const at = this.world().position(run.caster);
    const to = run.ground;
    const max = run.values.range;
    if (!at || !to || !(max > 0)) return undefined;
    const length = Math.hypot(to.x - at.x, to.y - at.y);
    const k = length > max ? max / length : 1;
    return { x: at.x + (to.x - at.x) * k, y: at.y + (to.y - at.y) * k };
  }

  /** A teleport behind the nearest enemy (B5.4c). */
  private behindTarget(skill: SkillDef): boolean {
    return skill.movement.kind === 'teleport' && skill.movement.behind_target;
  }

  /** The nearest enemy in the skill's shape, found as its attack would find it. */
  private nearestEnemy(
    caster: EntityId,
    skill: SkillDef,
    v: CastValues,
    options: { facing?: number; rewindMs?: number },
  ): EntityId | undefined {
    const combat = this.combat();
    const [first] = combat.findTargets(caster, this.shapeOf(skill, v), {
      facing: options.facing ?? combat.facingOf(caster),
      targets: 'enemy',
      rewindMs: options.rewindMs ?? 0,
    });
    return first?.entity;
  }

  /**
   * A frame's move of the caster (design 9.1, B5.4c), through combat, which moves with
   * movement's collision. A dash goes `distance` along the facing, stopped by walls and
   * cliffs, and its hit covers the path: a rectangle from where it started to `range` past
   * where it stopped, pushing along the way. A teleport goes there at once, or right behind
   * the nearest enemy and facing it; with nobody there the frame does nothing (false).
   */
  private moveCaster(run: Running): Partial<AttackSpec> | false | undefined {
    const { skill, values: v } = run;
    const kind = skill.movement.kind;
    if (kind === 'none') return undefined;
    const combat = this.combat();
    const world = this.world();
    const angle = this.facingOf(run);
    if (kind === 'dash') {
      const moved = combat.dash(run.caster, angle, v.distance);
      if (!moved) return false;
      return {
        origin: moved.from,
        facing: angle,
        pushAngle: angle,
        shape: { kind: 'rectangle', length: moved.moved + v.range, width: v.width },
      };
    }
    if (!this.behindTarget(skill)) {
      // To the picked spot, else along the way it was cast (not towards a target: a blink
      // away from a fight must go where the player points).
      const at = world.position(run.caster);
      if (!at) return false;
      const way = run.facing ?? combat.facingOf(run.caster);
      const to = (run.ground && this.groundOf(skill, v, at, run.ground)) ?? {
        x: at.x + Math.cos(way) * v.distance,
        y: at.y + Math.sin(way) * v.distance,
      };
      return combat.teleport(run.caster, to) ? {} : false;
    }
    // Behind the chosen target (B5.5), else the nearest enemy in the skill's shape.
    const target =
      (this.targetAt(run) ? run.target : undefined) ??
      this.nearestEnemy(run.caster, skill, v, { facing: angle, rewindMs: run.rewindMs });
    const from = world.position(run.caster);
    const there = target === undefined ? undefined : world.position(target);
    if (target === undefined || !from || !there) {
      this.ctx.log.debug('nobody to teleport behind', { skill: skill.id });
      return false;
    }
    // Beyond the target, as seen from the caster, just clear of it.
    const way = angleFrom(from, there, angle);
    const gap = this.radiusOf(target) + this.radiusOf(run.caster) + BEHIND_GAP;
    const moved = combat.teleport(run.caster, {
      x: there.x + Math.cos(way) * gap,
      y: there.y + Math.sin(way) * gap,
    });
    if (!moved) return false;
    return { facing: angleFrom(moved.to, there, way + Math.PI) };
  }

  private radiusOf(entity: EntityId): number {
    return this.combat().radiusOf(entity);
  }

  /** The skill's hit shape at a level: its own, or a union with more. */
  private shapeOf(skill: SkillDef, v: CastValues): HitShape {
    const t = skill.targeting;
    const main = shapeOf(t.shape, v.range, v.width, v.box);
    return t.union.length === 0
      ? main
      : {
          kind: 'union',
          shapes: [main, ...t.union.map((u) => shapeOf(u.shape, u.range, u.width, u.box))],
        };
  }

  /** The AttackSpec of one active frame (design 2.10.2 point 2). */
  private attackSpec(run: Running, effects: EffectEntry[]): AttackSpec {
    const { skill, values: v } = run;
    const t = skill.targeting;
    const s = skill.spawn;
    const shape = this.shapeOf(skill, v);
    const spec: AttackSpec = {
      source: String(skill.id),
      shape,
      spawn: s.kind,
      damagePercent: v.damagePercent,
      hits: v.hits,
      maxTargets: v.maxTargets,
      falloff: v.falloff,
      effects,
      data: this.powerData(run),
      // A cost's bonuses (better arrows) and the skill's own (a drain's lifesteal).
      bonuses: [...run.bonuses, ...bindBonuses(skill, v.row)],
      rewindMs: run.rewindMs,
      targets: FILTERS[t.filter === 'self' ? 'enemy' : t.filter],
    };
    // Towards the target, which goes first when the shape holds it (B5.5).
    const aimed = this.targetAt(run) !== undefined;
    if (run.facing !== undefined || this.aimPoint(run)) spec.facing = this.facingOf(run);
    if (aimed) spec.focus = run.target!;
    if (skill.damage.element) spec.element = skill.damage.element;
    if (skill.damage.kind !== 'weapon') spec.kind = skill.damage.kind;
    if (v.ignoreDefense > 0) spec.ignoreDefense = v.ignoreDefense;
    if (s.repeat_ms > 0) spec.repeatMs = s.repeat_ms;
    if (s.hit_limit > 0) spec.hitLimit = s.hit_limit;
    // A chain's jumps (B5.4c); triggered casts say so, so their hits fire no trigger.
    if (v.jumps > 0) spec.chain = { jumps: v.jumps, range: v.jumpRange, falloff: v.jumpFalloff };
    if (run.triggered) spec.triggered = true;
    // The tip ring (B5.11).
    if (v.tipPercent > 0 && v.tipFrom > 0) spec.tip = { from: v.tipFrom, percent: v.tipPercent };
    if (s.kind === 'projectile') {
      spec.projectile = {
        speed: s.speed,
        range: v.range,
        radius: s.radius,
        pierce: v.pierce,
        bounces: s.bounces,
        homing: s.homing,
        homingRange: s.homing_range,
        offset: s.offset,
        count: s.count,
        spread: s.spread,
        wall: s.wall,
        ...(s.lifetime_ms > 0 ? { lifetimeMs: s.lifetime_ms } : {}),
        ...(s.explosion_radius > 0
          ? { explosion: { radius: s.explosion_radius, damagePercent: s.explosion_percent } }
          : {}),
      };
    } else if (s.kind === 'zone') {
      spec.zone = {
        delayMs: s.delay_ms,
        durationMs: v.durationMs,
        tickMs: s.tick_ms,
        offset: s.offset,
      };
      // A ground-placed zone goes on the picked spot or its target (design 8.3: the target
      // is the centre; a heal aimed at the caster, on the caster); with neither, `offset`
      // ahead along the facing.
      const there = s.offset > 0 ? this.zoneAt(run) : undefined;
      if (there) {
        spec.origin = there;
        spec.zone.offset = 0;
      }
    }
    return spec;
  }

  /** Frames are left to run: a charge still held, or frames not reached yet. */
  private pending(run: Running): boolean {
    return run.charge !== undefined || run.next < run.frames.length;
  }

  /**
   * Ends a cast once: `skill.cast.ended` and the cast-end message. Cancelled before its
   * release, registry costs and `refund_percent` of the resource come back; after, nothing.
   */
  private finish(run: Running, cancelled: boolean): void {
    if (this.running.get(run.caster) !== run) return;
    this.running.delete(run.caster);
    if (cancelled && run.next === 0) this.refund(run);
    // A channel stopped while it pulses (an interrupt, a cancel) holds the caster only for
    // its recovery from now, as letting go does, not for the channel's longest time.
    if (run.channel?.held && run.next > 0) this.stopChannel(run, this.now());
    // Stopped after its release but before its time was up (a cancel, an interrupt).
    const until = Math.min(run.cancelAt, run.endsAt);
    if (run.next > 0 && until > this.now()) this.locks.set(run.caster, until);
    this.endEvent(run.caster, (run.origin ?? run.skill).id, cancelled, run.spaceId, run.at);
  }

  private refund(run: Running): void {
    const { bill } = run;
    if (bill.extra.length > 0) {
      this.ctx.effects.refundCosts(
        bill.extra,
        this.effectContext(run.caster, run.characterId, run.spaceId),
      );
    }
    const back = (bill.amount * run.skill.casting.refund_percent) / 100;
    if (back > 0 && run.characterId !== undefined) {
      this.restore(run.characterId, bill.resource, back);
    }
  }

  private endEvent(
    caster: EntityId,
    skillId: number,
    cancelled: boolean,
    spaceId: string,
    at: { x: number; y: number },
  ): void {
    this.ctx.events.emit(standardEvents.skillCastEnded, { caster, skillId, cancelled, spaceId });
    this.ctx.protocol.broadcast(
      castEnded,
      { caster, skill: skillId, cancelled },
      this.nearby(caster, spaceId, at),
    );
  }

  /**
   * Stops an entity's cast (cancelled when frames were left). Before the release the cost
   * comes back as the skill says; after it, the caster stays busy until the cast's cancel
   * window or end.
   */
  cancel(entity: EntityId): boolean {
    const run = this.running.get(entity);
    if (!run) return false;
    this.finish(run, this.pending(run));
    return true;
  }

  /** The entity's running cast. */
  casting(entity: EntityId): CastInfo | undefined {
    const run = this.running.get(entity);
    return run && { skill: (run.origin ?? run.skill).id, level: run.level, released: run.next > 0 };
  }

  // ---------------------------------------------------------------- cooldowns and charges

  private cooldownsOf(owner: string): Cooldowns {
    let cd = this.cooldowns.get(owner);
    if (!cd) {
      cd = { skills: new Map(), groups: new Map(), charges: new Map() };
      this.cooldowns.set(owner, cd);
    }
    return cd;
  }

  /**
   * Charges left now and when the next comes back (Infinity: all there), reading what is
   * kept without changing it. `max` is the level asked about; the recharge is the kept one.
   */
  private chargesNow(
    c: Charges | undefined,
    max: number,
    now: number,
  ): { left: number; nextAt: number } {
    if (!c) return { left: max, nextAt: Infinity };
    let { left, nextAt } = c;
    while (left < c.max && nextAt <= now) {
      left++;
      nextAt += c.rechargeMs;
    }
    // All back at the level they were used at: full at any level.
    if (left >= c.max || left >= max) return { left: max, nextAt: Infinity };
    return { left, nextAt };
  }

  /** Milliseconds until the skill can be cast: its cooldown, its group, or its next charge. */
  private waitFor(
    owner: string,
    skill: SkillDef,
    v: CastValues,
    now: number,
    free = false,
  ): number {
    const cd = this.cooldowns.get(owner);
    if (!cd) return 0;
    let wait = (cd.skills.get(skill.id) ?? 0) - now;
    // A free cast ignores the group's shared wait; the skill's own cooldown still holds.
    if (skill.timing.group && !free)
      wait = Math.max(wait, (cd.groups.get(skill.timing.group) ?? 0) - now);
    if (v.charges > 1) {
      const c = this.chargesNow(cd.charges.get(skill.id), v.charges, now);
      if (c.left <= 0) wait = Math.max(wait, c.nextAt - now);
    }
    return Math.max(0, wait);
  }

  /** Cooldowns start when the cast starts (design 9.3 step 3). */
  private startCooldown(owner: string, skill: SkillDef, v: CastValues, now: number): void {
    const cd = this.cooldownsOf(owner);
    if (v.charges > 1) {
      const c = this.chargesNow(cd.charges.get(skill.id), v.charges, now);
      cd.charges.set(skill.id, {
        left: c.left - 1,
        max: v.charges,
        rechargeMs: v.rechargeMs,
        // A full set starts recharging now; otherwise the next one keeps its time.
        nextAt: c.nextAt === Infinity ? now + v.rechargeMs : c.nextAt,
      });
    }
    if (v.cooldownMs > 0) cd.skills.set(skill.id, now + v.cooldownMs);
    const group = skill.timing.group;
    const groupMs = skill.timing.group_ms || v.cooldownMs;
    if (group && groupMs > 0) {
      cd.groups.set(group, Math.max(cd.groups.get(group) ?? 0, now + groupMs));
    }
  }

  /**
   * Ends a player's waits at once (B5.11b): the cooldown and charges of each skill named (all
   * of them when none is), and with `groups` the shared waits of their groups (every group
   * when none is named). The client hears each skill that changed. A trigger's own internal
   * cooldown is kept elsewhere and never reset. With none named, `running` (the skill whose
   * effect is doing the reset) keeps the cooldown, charge and shared wait its own cast just
   * started, so a reset-all skill cannot cast itself endlessly.
   */
  resetCooldowns(
    characterId: number,
    skills: readonly number[],
    groups: boolean,
    levels: ReadonlyMap<number, number>,
    running?: number,
  ): void {
    const owner = this.ownerKey(0, characterId);
    const cd = this.cooldowns.get(owner);
    if (!cd) return;
    const entity = this.combat().entityOf(characterId);
    // Every skill it can hear about: the ones it learned and the ones named.
    const heard = new Map<number, SkillDef>();
    for (const [id, level] of levels) {
      const skill = this.skill(id);
      if (skill && level > 0) heard.set(id, skill);
    }
    for (const id of skills) {
      const skill = this.skill(id);
      if (skill) heard.set(id, skill);
    }
    const stateOf = (skill: SkillDef) =>
      this.cooldownState(owner, skill, castValues(skill, Math.max(1, levels.get(skill.id) ?? 1)));
    const before = new Map([...heard].map(([id, skill]) => [id, JSON.stringify(stateOf(skill))]));
    if (skills.length === 0) {
      const own = running === undefined ? undefined : this.skill(running);
      const kept = own && {
        wait: cd.skills.get(own.id),
        charges: cd.charges.get(own.id),
        group: own.timing.group ? cd.groups.get(own.timing.group) : undefined,
      };
      cd.skills.clear();
      cd.charges.clear();
      if (groups) cd.groups.clear();
      if (own && kept) {
        if (kept.wait !== undefined) cd.skills.set(own.id, kept.wait);
        if (kept.charges !== undefined) cd.charges.set(own.id, kept.charges);
        if (groups && own.timing.group && kept.group !== undefined) {
          cd.groups.set(own.timing.group, kept.group);
        }
      }
    } else {
      for (const id of skills) {
        cd.skills.delete(id);
        cd.charges.delete(id);
        const group = this.skill(id)?.timing.group;
        if (groups && group) cd.groups.delete(group);
      }
    }
    const conn = entity === undefined ? undefined : this.own(entity);
    for (const [id, skill] of heard) {
      const state = stateOf(skill);
      if (JSON.stringify(state) !== before.get(id)) conn?.send(cooldownMessage, state);
    }
  }

  /** Milliseconds until an entity can cast a skill again at a level (0: ready). Reads only. */
  readyIn(entity: EntityId, skillId: number, level = 1): number {
    const skill = this.skill(skillId);
    if (!skill) return 0;
    const owner = this.ownerKey(entity, this.characterOf(entity));
    return this.waitFor(owner, skill, castValues(skill, level), this.now());
  }

  /** Charges left at a level (skills with more than one). Reads only. */
  charges(entity: EntityId, skillId: number, level = 1): number {
    const skill = this.skill(skillId);
    if (!skill) return 0;
    const v = castValues(skill, level);
    const owner = this.ownerKey(entity, this.characterOf(entity));
    const kept = this.cooldowns.get(owner)?.charges.get(skillId);
    return this.chargesNow(kept, v.charges, this.now()).left;
  }

  /** What the caster's client is told about a skill's cooldown, charges and group. */
  private cooldownState(owner: string, skill: SkillDef, v: CastValues): CooldownState {
    const now = this.now();
    const cd = this.cooldowns.get(owner);
    const charges =
      v.charges > 1 ? this.chargesNow(cd?.charges.get(skill.id), v.charges, now) : undefined;
    const group = skill.timing.group;
    return {
      skill: skill.id,
      readyMs: Math.ceil(this.waitFor(owner, skill, v, now)),
      charges: Math.min(255, charges?.left ?? 0),
      rechargeMs: charges && charges.nextAt !== Infinity ? Math.ceil(charges.nextAt - now) : 0,
      group,
      groupMs: group ? Math.ceil(Math.max(0, (cd?.groups.get(group) ?? 0) - now)) : 0,
    };
  }

  /**
   * A character's skills that are not ready, short of charges or locked by their group, at
   * their learned levels: what its client is told on entering the world.
   */
  cooldownsFor(characterId: number, levels: ReadonlyMap<number, number>): CooldownState[] {
    const owner = this.ownerKey(0, characterId);
    if (!this.cooldowns.has(owner)) return [];
    const out: CooldownState[] = [];
    for (const [skillId, level] of levels) {
      const skill = this.skill(skillId);
      if (!skill || level <= 0) continue;
      const v = castValues(skill, level);
      const state = this.cooldownState(owner, skill, v);
      if (state.readyMs > 0 || state.groupMs > 0 || (v.charges > 1 && state.charges < v.charges)) {
        out.push(state);
      }
    }
    return out;
  }

  /** Forgets cooldowns that ran out, charges that all came back, and old locks. */
  private sweep(now: number): void {
    for (const [owner, cd] of this.cooldowns) {
      for (const [k, at] of cd.skills) if (at <= now) cd.skills.delete(k);
      for (const [k, at] of cd.groups) if (at <= now) cd.groups.delete(k);
      for (const [k, c] of cd.charges) {
        if (this.chargesNow(c, c.max, now).nextAt === Infinity) cd.charges.delete(k);
      }
      if (cd.skills.size + cd.groups.size + cd.charges.size === 0) this.cooldowns.delete(owner);
    }
    for (const [entity, until] of this.locks) if (until <= now) this.locks.delete(entity);
  }

  // ---------------------------------------------------------------- toggles

  isOn(entity: EntityId, skillId: number): boolean {
    return this.toggles.get(entity)?.has(skillId) ?? false;
  }

  /** Toggles that are on, by skill id. */
  toggledOn(entity: EntityId): number[] {
    return [...(this.toggles.get(entity)?.keys() ?? [])];
  }

  private toggleOn(
    caster: EntityId,
    characterId: number | undefined,
    skill: SkillDef,
    level: number,
    pays: boolean,
    now: number,
  ): void {
    let list = this.toggles.get(caster);
    if (!list) this.toggles.set(caster, (list = new Map()));
    const toggle: Toggle = {
      skill,
      level,
      characterId,
      pays,
      nextAt: now + skill.toggle.interval_ms,
    };
    list.set(skill.id, toggle);
    this.keepStatus(caster, toggle, true);
    this.own(caster)?.send(toggleMessage, { skill: skill.id, on: true });
  }

  /**
   * Keeps the toggle's status on the caster for two intervals; each paid interval renews it,
   * so it also lapses by itself if skills stops (a reload). Without status-effects the entry
   * is skipped and logged once, when the toggle goes on.
   */
  private keepStatus(caster: EntityId, t: Toggle, first: boolean): void {
    if (!first && !this.ctx.effects.hasEffect('status-effects.apply')) return;
    const space = this.world().spaceOf(caster);
    // Held by the skill: renewing only extends that copy, whatever the status's stacking rule.
    const entries = [
      {
        type: 'status-effects.apply',
        params: {
          status: t.skill.toggle.status,
          duration_ms: t.skill.toggle.interval_ms * 2,
          holder: holderOf(t.skill.id),
        },
      },
    ];
    void this.ctx.effects
      .run(entries, this.effectContext(caster, t.characterId, space?.id ?? ''))
      .catch((err: unknown) =>
        this.ctx.log.error('toggle status failed', { skill: t.skill.id, err: String(err) }),
      );
  }

  /** Turns a toggle off and takes its status away. */
  toggleOff(caster: EntityId, skillId: number): boolean {
    const list = this.toggles.get(caster);
    const t = list?.get(skillId);
    if (!list || !t) return false;
    list.delete(skillId);
    if (list.size === 0) this.toggles.delete(caster);
    if (this.ctx.effects.hasEffect('status-effects.remove')) {
      const space = this.world().spaceOf(caster);
      void this.ctx.effects
        .run(
          [
            {
              type: 'status-effects.remove',
              params: { status: t.skill.toggle.status, holder: holderOf(skillId) },
            },
          ],
          this.effectContext(caster, t.characterId, space?.id ?? ''),
        )
        .catch((err: unknown) =>
          this.ctx.log.error('toggle status failed', { skill: skillId, err: String(err) }),
        );
    }
    this.own(caster)?.send(toggleMessage, { skill: skillId, on: false });
    return true;
  }

  /** A toggle's interval: it pays its cost again, or goes off when it cannot. */
  private drain(caster: EntityId, t: Toggle, now: number): void {
    const health = this.combat().health(caster);
    const space = this.world().spaceOf(caster);
    if (!health || health.dead || !space) {
      this.toggleOff(caster, t.skill.id);
      return;
    }
    if (t.pays && t.characterId !== undefined) {
      const values = castValues(t.skill, t.level);
      const effectContext = this.effectContext(caster, t.characterId, space.id);
      const billed = this.bill(caster, t.characterId, t.skill, values, effectContext);
      if (!billed.ok || !this.pay(caster, t.characterId, billed.bill, effectContext).ok) {
        this.toggleOff(caster, t.skill.id);
        return;
      }
    }
    t.nextAt = now + t.skill.toggle.interval_ms;
    this.keepStatus(caster, t, false);
  }

  // ---------------------------------------------------------------- forms (B5.4c)

  /**
   * A transformation's first frame: the caster takes its form (one at a time, so another
   * form ends first) and keeps its status under its own holder, for the form's time.
   */
  private startForm(run: Running): void {
    const { skill, values: v, caster } = run;
    if (this.forms.has(caster)) this.endForm(caster);
    const now = this.now();
    const swaps = new Map(skill.transform.replaces.map((r) => [r.skill, r.with]));
    this.forms.set(caster, {
      skill,
      level: run.level,
      characterId: run.characterId,
      startedAt: now,
      until: now + v.transformMs,
      swaps,
      swappedIn: new Set(swaps.values()),
    });
    if (skill.transform.status) {
      this.runOn(caster, run.characterId, skill.id, [
        {
          type: 'status-effects.apply',
          params: {
            status: skill.transform.status,
            duration_ms: v.transformMs,
            holder: formHolder(skill.id),
          },
        },
      ]);
    }
    this.formChanged(caster, run.characterId);
  }

  /** Ends an entity's form and takes its status away; its hotbar shows the real skills again. */
  endForm(entity: EntityId): boolean {
    const form = this.forms.get(entity);
    if (!form) return false;
    this.forms.delete(entity);
    const status = form.skill.transform.status;
    if (status && this.ctx.effects.hasEffect('status-effects.remove')) {
      this.runOn(entity, form.characterId, form.skill.id, [
        { type: 'status-effects.remove', params: { status, holder: formHolder(form.skill.id) } },
      ]);
    }
    this.formChanged(entity, form.characterId);
    return true;
  }

  /** The transformation skill whose form an entity is in. */
  formOf(entity: EntityId): { skill: number; level: number; remainingMs: number } | undefined {
    const form = this.forms.get(entity);
    return (
      form && {
        skill: form.skill.id,
        level: form.level,
        remainingMs: Math.max(0, form.until - this.now()),
      }
    );
  }

  /** Which skill casts which in the entity's form (the hotbar shows the swap). */
  swaps(entity: EntityId): ReadonlyMap<number, number> {
    const form = this.forms.get(entity)?.swaps;
    const chain = this.chains.get(entity);
    if (!chain) return form ?? new Map();
    return new Map([...(form ?? []), [chain.base, chain.next]]);
  }

  /** A character's form swaps, by its entity in the world (none when it is not there). */
  swapsFor(characterId: number): ReadonlyMap<number, number> {
    const entity = this.combat().entityOf(characterId);
    return entity === undefined ? new Map() : this.swaps(entity);
  }

  /**
   * Forms end when their time is up, and when their status went early (a dispel, the
   * player cancelling it) while status-effects is on; the status is looked at from the tick
   * after the form started.
   */
  private checkForms(now: number): void {
    const asks = this.ctx.conditions.has('status-effects.has');
    for (const [entity, form] of [...this.forms]) {
      const status = form.skill.transform.status;
      const gone =
        asks &&
        status !== '' &&
        now > form.startedAt &&
        !this.ctx.conditions.evaluate(
          { condition: 'status-effects.has', params: { status } },
          entity,
        );
      if (now >= form.until || gone) this.endForm(entity);
    }
  }

  private runOn(
    entity: EntityId,
    characterId: number | undefined,
    skillId: number,
    entries: EffectEntry[],
  ): void {
    const space = this.world().spaceOf(entity);
    void this.ctx.effects
      .run(entries, this.effectContext(entity, characterId, space?.id ?? ''))
      .catch((err: unknown) =>
        this.ctx.log.error('skill status failed', { skill: skillId, err: String(err) }),
      );
  }

  // ---------------------------------------------------------------- triggers (B5.4c)

  /**
   * A trigger's skill: its first frame's hit (or its effects on the caster for `self`) at
   * once, free, facing `toward`, with no cast time, cooldown or cast events, and marked as
   * triggered so its hits set off no trigger. Nothing for the dead, the blocked (a stun) or
   * a caster not on a map.
   */
  strikeNow(
    caster: EntityId,
    characterId: number | undefined,
    skillId: number,
    level: number,
    toward?: EntityId,
  ): boolean {
    const skill = this.skill(skillId);
    if (!skill || skill.category === 'passive' || level <= 0) return false;
    const health = this.combat().health(caster);
    const world = this.world();
    const space = world.spaceOf(caster);
    const at = world.position(caster);
    if (!health || health.dead || !space || !at || this.blocked(caster)) return false;
    const there = toward === undefined ? undefined : world.position(toward);
    const now = this.now();
    const values = castValues(skill, level);
    const run: Running = {
      caster,
      characterId,
      skill,
      level,
      values,
      scale: 1,
      triggered: true,
      spaceId: space.id,
      at: { x: at.x, y: at.y },
      knocks: { pushes: 0, large: 0 },
      facing: there ? angleFrom(at, there, this.combat().facingOf(caster)) : undefined,
      rewindMs: 0,
      frames: [now],
      next: 1,
      endsAt: now,
      cancelAt: now,
      bill: NOTHING,
      bonuses: [],
    };
    this.strike(run);
    return true;
  }

  /** Players near a trigger's holder see it fire (`skills.triggered`), for its look. */
  announceTriggered(caster: EntityId, skillId: number, other: EntityId | null): void {
    const world = this.world();
    const space = world.spaceOf(caster);
    const at = world.position(caster);
    if (!space || !at) return;
    this.ctx.protocol.broadcast(
      triggeredMessage,
      { caster, skill: skillId, target: other ?? 0 },
      this.nearby(caster, space.id, at),
    );
  }

  // ---------------------------------------------------------------- the clock and interrupts

  /**
   * Advances to `time` (each tick, before combat's missiles move): interrupts, due active
   * frames, ends, and toggle intervals. Time never runs backwards.
   */
  step(time: number): void {
    this.time = Math.max(this.time, time);
    const now = this.time;
    for (const run of [...this.running.values()]) {
      if (this.running.get(run.caster) !== run) continue;
      if (this.interrupted(run)) this.finish(run, this.pending(run));
      else this.advance(run, now);
    }
    for (const [entity, list] of [...this.toggles]) {
      for (const t of [...list.values()]) if (t.nextAt <= now) this.drain(entity, t, now);
    }
    this.checkForms(now);
    for (const [entity, chain] of [...this.chains]) if (now > chain.until) this.endChain(entity);
    this.charging(now);
    if (now >= this.nextSweepAt) {
      this.nextSweepAt = now + SWEEP_MS;
      this.sweep(now);
    }
    this.afterStep(now);
  }

  /**
   * Death, leaving the map, a stun, a large knockback (design 9.3), or moving when the skill
   * does not allow it. A smaller push moves the caster, but that is not the caster moving:
   * it stands still again from where the push left it.
   */
  private interrupted(run: Running): boolean {
    const combat = this.combat();
    const health = combat.health(run.caster);
    if (!health || health.dead) return true;
    const world = this.world();
    if (world.spaceOf(run.caster)?.id !== run.spaceId) return true;
    if (this.blocked(run.caster)) return true;
    const knocks = combat.knockbacks(run.caster);
    if (knocks.large !== run.knocks.large) return true;
    const pushed = knocks.pushes !== run.knocks.pushes;
    run.knocks = knocks;
    if (!run.skill.casting.move_allowed) {
      const p = world.position(run.caster);
      if (!p) return true;
      if (!run.still || pushed) run.still = { x: p.x, y: p.y };
      else if (Math.hypot(p.x - run.still.x, p.y - run.still.y) > STILL) return true;
    }
    return false;
  }

  /** The entity died: its cast is cancelled, its toggles go off and its form ends. */
  onKilled(entity: EntityId): void {
    this.cancel(entity);
    for (const skillId of this.toggledOn(entity)) this.toggleOff(entity, skillId);
    this.endForm(entity);
    this.endChain(entity);
  }

  /**
   * Damage cancels skills that say so before their release; a channel that says so stops
   * pulsing when damaged after it (as if let go: it recovers and ends, not cancelled).
   */
  onDamaged(entity: EntityId, amount: number): void {
    const run = this.running.get(entity);
    if (!run || !(amount > 0) || !run.skill.casting.interrupted_by_damage) return;
    if (run.next === 0) this.finish(run, true);
    else if (run.channel?.held) this.stopChannel(run, this.now());
  }

  /**
   * Skills a character no longer has (an SP reset, B3.3b): a cast of one ends, as a
   * cancel, its toggles go off and its form ends.
   */
  forgot(characterId: number, skills: ReadonlySet<number>): void {
    if (skills.size === 0) return;
    for (const run of [...this.running.values()]) {
      if (run.characterId === characterId && skills.has((run.origin ?? run.skill).id)) {
        this.finish(run, this.pending(run));
      }
    }
    for (const [entity, list] of [...this.toggles]) {
      for (const [skillId, t] of [...list]) {
        if (t.characterId === characterId && skills.has(skillId)) this.toggleOff(entity, skillId);
      }
    }
    for (const [entity, form] of [...this.forms]) {
      if (form.characterId === characterId && skills.has(form.skill.id)) this.endForm(entity);
    }
    for (const [entity, chain] of [...this.chains]) {
      if (chain.characterId === characterId && skills.has(chain.base)) this.endChain(entity);
    }
    // Buffs a self skill put on the caster end with it (B5.4c): only the copies the caster
    // gave itself. Buffs given to others, and the same buff from someone else, stay.
    const entity = this.combat().entityOf(characterId);
    if (entity === undefined || !this.ctx.effects.hasEffect('status-effects.remove')) return;
    for (const skillId of skills) {
      const skill = this.skill(skillId);
      if (skill?.targeting.filter !== 'self') continue;
      const keys = new Set(
        skill.effects
          .filter((e) => e.type === 'status-effects.apply')
          .map((e) => e.params.status)
          .filter((k): k is string => typeof k === 'string'),
      );
      const entries = [...keys].map((status) => ({
        type: 'status-effects.remove',
        params: { status, from_source: true },
      }));
      if (entries.length > 0) this.runOn(entity, characterId, skillId, entries);
    }
  }

  /** A player left the world: the entity is gone, so its cast ends, its toggles drop and its form ends. */
  onLeft(characterId: number): void {
    for (const run of [...this.running.values()]) {
      if (run.characterId === characterId) this.finish(run, this.pending(run));
    }
    for (const [entity, list] of [...this.toggles]) {
      for (const [skillId, t] of [...list]) {
        if (t.characterId === characterId) this.toggleOff(entity, skillId);
      }
    }
    for (const [entity, form] of [...this.forms]) {
      if (form.characterId === characterId) this.endForm(entity);
    }
    for (const [entity, chain] of [...this.chains]) {
      if (chain.characterId === characterId) this.endChain(entity);
    }
  }

  // ---------------------------------------------------------------- clients

  /** Connections of players near a point of a map, and the caster's own. */
  private nearby(
    caster: EntityId,
    spaceId: string,
    at: { x: number; y: number },
  ): (conn: Connection) => boolean {
    const world = this.world();
    const radius = this.settings().nearbyRadius;
    return (conn) => {
      if (conn.view?.spaceId !== spaceId) return false;
      if (conn.view.entity === caster) return true;
      const p = world.position(conn.view.entity);
      return !!p && Math.hypot(p.x - at.x, p.y - at.y) <= radius;
    };
  }

  private own(entity: EntityId): Connection | undefined {
    return this.ctx.connections.list().find((c) => c.view?.entity === entity);
  }

  private announceStart(
    caster: EntityId,
    spaceId: string,
    at: { x: number; y: number },
    skill: SkillDef,
    level: number,
    facing: number | undefined,
    windupMs: number,
    durationMs: number,
  ): void {
    this.ctx.protocol.broadcast(
      castStarted,
      {
        caster,
        skill: skill.id,
        level: Math.min(255, level),
        aimed: facing !== undefined,
        facing: facing ?? 0,
        windupMs: Math.round(windupMs),
        durationMs: Math.round(durationMs),
        animation: this.animation(caster, skill),
      },
      this.nearby(caster, spaceId, at),
    );
  }

  /** The animation this caster's weapon plays for a skill (B5.11); empty without a combatant. */
  private animation(caster: EntityId, skill: SkillDef): string {
    if (!skill.casting.animation && Object.keys(skill.casting.weapon_animations).length === 0) {
      return '';
    }
    try {
      return animationFor(skill, this.combat().weaponOf(caster));
    } catch {
      return skill.casting.animation;
    }
  }

  private sendCooldown(caster: EntityId, owner: string, skill: SkillDef, v: CastValues): void {
    this.own(caster)?.send(cooldownMessage, this.cooldownState(owner, skill, v));
  }
}

function shapeOf(
  kind: 'arc' | 'circle' | 'rectangle' | 'line' | 'ring' | 'box',
  range: number,
  width: number,
  box: CastValues['box'],
): HitShape {
  switch (kind) {
    case 'box':
      return { kind, ...box };
    case 'arc':
      return { kind, radius: range, angle: width };
    case 'circle':
      return { kind, radius: range };
    case 'ring':
      return { kind, inner: Math.min(width, range), outer: range };
    default:
      return { kind, length: range, width };
  }
}
