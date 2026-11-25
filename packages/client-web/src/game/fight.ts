import type { GameClient, Input } from '@mmorpg/client-core';
import type { MessageDef } from '@mmorpg/sdk';
import {
  directionOfAngle,
  EffectLayer,
  ScreenShake,
  Sparks,
  TelegraphLayer,
  type Direction,
  type SheetDef,
  type SpriteTint,
} from '@mmorpg/render-core';
import {
  diedMessage,
  healedMessage,
  healthMessage,
  hitMessage,
  projectileEndMessage,
  projectileMessage,
  reactionMessage,
  revivedMessage,
  swingMessage,
  TELEGRAPH_SHAPES,
  telegraphMessage,
} from '@mmorpg/module-combat/client';
import {
  castEnded,
  castReleased,
  castStarted,
  triggeredMessage,
  type SkillLook,
} from '@mmorpg/module-skills/client';
import { statusLooksMessage } from '@mmorpg/module-status-effects/client';
import type { Stage } from '../render/stage.js';
import { nameShown, useUi } from '../store.js';
import { api, t } from './api.js';
import { loadEffects, type Effect } from './effect-art.js';
import { loadMonsterSheets, MISSED_SWEEPS, MonsterBook, type MonsterInfo } from './monsters.js';
import { Overheads } from './overhead.js';

/** What the fight on screen needs from the world. */
export interface FightDeps {
  stage: Stage;
  input: Input;
  /** Where an entity is drawn now (its feet), or undefined when it is not drawn. */
  where(entity: number): { x: number; y: number; z: number } | undefined;
  /** The ground's height at a map point. */
  groundZ(x: number, y: number): number;
  /**
   * Whether the player's own attack has something to swing at (an enemy chosen); false
   * waits for the server's swing, which does not come when nobody is in reach (B5.5b).
   * Without it the key swings at once.
   */
  hasTarget?: () => boolean;
  /** The effect art and monster sheets, loaded once (the game's own files by default). */
  loadEffects?: () => Promise<Map<string, Effect>>;
  loadSheets?: () => Promise<Map<string, SheetDef>>;
}

/** The pose an entity is drawn in this frame (LiveWorld's per-frame step, filled in place). */
export interface Pose {
  direction: Direction;
  animation: string;
  opacity: number;
  tint: SpriteTint;
  /** Its animation starts again from the first frame: a new swing of the same attack. */
  restart: boolean;
}

/** One status as it looks on its holder (status-effects' `status-effects.looks`). */
interface StatusLook {
  key: string;
  category: string;
  tint: string;
  effect: string;
  stealth: boolean;
  invincible: boolean;
}

/** An attack, a cast or a flinch playing. */
interface Action {
  animation: string;
  /** Until when (fight clock). */
  until: number;
  /** Facing a way while it plays, or its own facing. */
  direction: Direction | null;
  /** Not drawn yet: its first frame plays it from the start, even the same one again. */
  fresh: boolean;
}

/** What the fight shows on one entity. */
interface Body {
  action: Action | null;
  blinkUntil: number;
  flashUntil: number;
  /** When it died (fight clock); -1 alive. */
  deadAt: number;
  statuses: StatusLook[];
  tint: SpriteTint | null;
  faded: boolean;
  /** Its statuses' looping effects, playing over it. */
  fx: { id: number; lift: number }[];
  /** Hit sparks played on it (tests, debugging). */
  sparks: number;
  /** Sweeps in a row it was not on screen: it is forgotten after a few. */
  missed: number;
}

interface Flying {
  fx: number;
  /** Its effect art's name. */
  art: string;
  owner: number;
  x: number;
  y: number;
  /** The ground where it set off: it flies level from there. */
  z: number;
  angle: number;
  speed: number;
  /** When it set off from (x, y) (fight clock). */
  from: number;
  light: number | null;
  trailAt: number;
}

/**
 * Each status category's colour when its status names none (B5.9b): a colour over the
 * holder, a plain shape (owner, engine-drawn-shapes). `special` has none.
 */
export const CATEGORY_TINTS: Record<string, number> = {
  crowd_control: 0x8fb3ff,
  damage_over_time: 0x7ad66b,
  heal_over_time: 0x9df0b0,
  buff: 0xffe08a,
  debuff: 0xb48cff,
};
export const INVINCIBLE_TINT = 0xfff3b0;
export const STATUS_TINT = 0.32;
const FLASH_MS = 90;
export const SWING_MS = 520;
/**
 * A monster's body starts to fade this long after it died, and is gone this long after
 * that: inside mobs' corpse time (`corpseMs`, 1000 by default), so the fade shows before
 * the body is taken away.
 */
export const FADE_AFTER_MS = 400;
export const FADE_MS = 500;
/** Opacity of a stealthed body: drawn faded for everyone, never hidden (B5.4c). */
export const STEALTH_OPACITY = 0.45;
/** The chest of a standing body above its feet, where hits and casts play. */
const CHEST = 26;
/** Over the head: sleep and stun play here. */
const OVER_HEAD = 54;
const ABOVE: ReadonlySet<string> = new Set(['sleep', 'stun']);
/** A projectile's height above the ground. */
const FLIGHT = 22;
/** A projectile nothing ended (a lost message) goes after this long. */
export const MAX_FLIGHT_MS = 8000;
/** A skill's own look stays tied to its caster's hits this long after the cast. */
export const CAST_MEMORY_MS = 3000;
/** The longest a cast is drawn (a charge held): its release or end comes before. */
const MAX_CAST_MS = 10_000;
/** How long the red edge flash of a hard hit lasts. */
const EDGE_FLASH_MS = 260;

const NO_TINT: SpriteTint = { r: 1, g: 1, b: 1, amount: 0 };
export const WHITE: SpriteTint = { r: 1, g: 1, b: 1, amount: 0.85 };

export function tintOf(colour: number, amount: number): SpriteTint {
  return {
    r: ((colour >> 16) & 255) / 255,
    g: ((colour >> 8) & 255) / 255,
    b: (colour & 255) / 255,
    amount,
  };
}

/**
 * A fight on screen (B5.9b): monsters and summons drawn and named, everyone's attacks,
 * casts, releases and triggers played, projectiles flying, ground telegraphs, hit sparks
 * with particles and light, screen shake, hit flashes and blinks, status looks, deaths, and
 * monsters' HP bars. It only draws what the server says (design 9.10: the client never
 * resolves combat); the damage numbers and the target panel are the HUD's (B5.9), the
 * target ring targeting's (B5.5).
 */
export class Fight {
  readonly effects: EffectLayer;
  readonly sparks: Sparks;
  readonly telegraphs: TelegraphLayer;
  readonly shake = new ScreenShake();
  readonly overheads: Overheads;
  readonly monsters: MonsterBook;
  private sheets: Map<string, SheetDef> | undefined;
  private art = new Map<string, Effect>();
  /** The effect art has loaded (or failed to): statuses' loops start only then. */
  private artReady = false;
  private readonly bodies = new Map<number, Body>();
  private readonly flying = new Map<number, Flying>();
  private readonly lastCast = new Map<number, { skill: number; at: number }>();
  private skillLooks = new Map<number, SkillLook>();
  private readonly listening: (() => void)[] = [];
  private client: GameClient | undefined;
  private stopAttackKey: (() => void) | undefined;
  private you = 0;
  /** When the player's own attack key last swung (the swing starts at once, design 2.6). */
  private ownSwingAt = -Infinity;
  /** The player's weapon's swing, as the server last played it. */
  private ownAnimation = 'slash';
  private clock = 0;
  /** Animations the paper dolls have (the published sprite definition). */
  private dollAnimations: ReadonlySet<string> = new Set(['walk', 'idle', 'slash', 'hurt']);
  /** The red flash at the screen's edge when the player takes a hard hit. */
  private readonly flash: HTMLElement;
  private flashLeft = 0;
  /** Frame size, kept for the per-frame callbacks. */
  private width = 0;
  private height = 0;
  /** What the fight has shown so far (tests, debugging). */
  readonly counts = {
    swings: 0,
    casts: 0,
    releases: 0,
    triggers: 0,
    hits: 0,
    sparks: 0,
    projectiles: 0,
    trails: 0,
    telegraphs: 0,
    statusLooks: 0,
    deaths: 0,
    revives: 0,
    flashes: 0,
  };

  /** Told a hit or a heal's HP, for NPCs that fight (guards, escorts: npcs draws their bars). */
  onHp: (entity: number, hp: number, maxHp: number) => void = () => {};
  /** Told a body stood up again. */
  onRevive: (entity: number) => void = () => {};

  constructor(private readonly deps: FightDeps) {
    const pitch = deps.stage.view.settings.pitch;
    this.effects = new EffectLayer(pitch);
    this.sparks = new Sparks();
    this.telegraphs = new TelegraphLayer();
    deps.stage.scene.add(this.telegraphs.group, this.effects.group, this.sparks.points);
    this.overheads = new Overheads(deps.stage.view);
    this.monsters = new MonsterBook(() => this.sheets);
    this.flash = document.createElement('div');
    this.flash.id = 'hit-flash';
    Object.assign(this.flash.style, {
      position: 'fixed',
      inset: '0',
      pointerEvents: 'none',
      opacity: '0',
      background: 'radial-gradient(ellipse at center, transparent 55%, rgba(200, 24, 24, 0.55))',
    });
    document.getElementById('ui')?.before(this.flash);
    // The art loads once; monsters on sheets wait for it, effects play once it is in.
    void (deps.loadSheets ?? loadMonsterSheets)().then((s) => void (this.sheets = s));
    void (deps.loadEffects ?? loadEffects)()
      .catch(() => new Map<string, Effect>())
      .then((a) => {
        this.art = a;
        this.artReady = true;
      });
  }

  /** The LPC monster sheets once loaded (NPCs drawn whole use them too, B6.6). */
  get sheetDefs(): Map<string, SheetDef> | undefined {
    return this.sheets;
  }

  /** The animations the paper dolls have: one they lack plays as idle. */
  setAnimations(names: Iterable<string>): void {
    this.dollAnimations = new Set(names);
  }

  /**
   * Listens on a new connection, before it connects (messages must be known to decode):
   * the newest is the one heard, a rejoin's replaces the last. What the server tells once
   * per sight (statuses, who lies dead) is told again on it, so the old word goes.
   */
  attach(client: GameClient): void {
    this.detach();
    this.client = client;
    this.monsters.attach(client);
    for (const b of this.bodies.values()) {
      b.deadAt = -1;
      b.statuses = [];
      b.tint = null;
      b.faded = false;
      this.stopFx(b);
    }
    const on = <T>(def: MessageDef<T>, fn: (m: T) => void) =>
      this.listening.push(client.on(def, (m) => this.client === client && fn(m)));
    on(hitMessage, (m) => this.hit(m));
    on(healedMessage, (m) => {
      this.monsters.setHp(m.target, m.hp, m.maxHp);
      this.onHp(m.target, m.hp, m.maxHp);
    });
    on(healthMessage, (m) => this.ownHealth(m.dead));
    on(reactionMessage, (m) => this.reaction(m));
    on(diedMessage, (m) => this.died(m.target));
    on(revivedMessage, (m) => {
      this.revived(m.target);
      this.onRevive(m.target);
    });
    on(swingMessage, (m) => this.swing(m.attacker, m.facing, m.animation));
    on(castStarted, (m) => this.cast(m));
    on(castEnded, (m) => {
      const b = this.bodies.get(m.caster);
      if (m.cancelled && b) b.action = null;
    });
    on(castReleased, (m) => this.released(m.caster, m.skill, m.animation));
    on(triggeredMessage, (m) => this.triggered(m.caster, m.skill, m.target));
    on(projectileMessage, (m) => this.projectile(m));
    on(projectileEndMessage, (m) => this.projectileEnd(m));
    on(telegraphMessage, (m) => this.telegraph(m));
    on(statusLooksMessage, (m) => this.statusLooks(m.entity, m.statuses));
    void api<{ looks: SkillLook[] }>('/skills/looks')
      .then((r) => {
        if (this.client === client) this.skillLooks = new Map(r.looks.map((l) => [l.skill, l]));
      })
      .catch(() => {
        // The server runs without skills: casts play the spellcast animation.
      });
  }

  detach(): void {
    for (const stop of this.listening.splice(0)) stop();
    this.monsters.detach();
    this.client = undefined;
  }

  /** The player's own entity once in the world; its attack key swings at once. */
  setYou(entity: number): void {
    this.you = entity;
    this.stopAttackKey?.();
    this.stopAttackKey = this.deps.input.onPress('attack', () => this.ownSwing());
  }

  private ownSwing(): void {
    if (this.deps.hasTarget && !this.deps.hasTarget()) return;
    const b = this.body(this.you);
    if (b.deadAt >= 0 || (b.action && this.clock < b.action.until)) return;
    this.ownSwingAt = this.clock;
    this.act(b, this.ownAnimation, SWING_MS, null);
  }

  private body(entity: number): Body {
    let b = this.bodies.get(entity);
    if (!b) {
      b = {
        action: null,
        blinkUntil: -1,
        flashUntil: -1,
        deadAt: -1,
        statuses: [],
        tint: null,
        faded: false,
        fx: [],
        sparks: 0,
        missed: 0,
      };
      this.bodies.set(entity, b);
    }
    return b;
  }

  /** Starts an action from its first frame (a swing of the same attack again too). */
  private act(b: Body, animation: string, ms: number, direction: Direction | null): void {
    b.action = { animation, until: this.clock + ms, direction, fresh: true };
  }

  /** How an entity is drawn when it is a monster (undefined: not one, or its art loads). */
  monsterBody(entity: number, library: Parameters<MonsterBook['body']>[1]) {
    return this.monsters.body(entity, library);
  }

  /** Whether an entity is a monster or a summon the server named. */
  isMonster(entity: number): boolean {
    return this.monsters.get(entity) !== undefined;
  }

  /**
   * Fills in the pose an entity is drawn in this frame: an attack, a cast or a flinch
   * (started again from its first frame when it is new), or its death (for a sheet monster
   * `die`, for a paper doll the fall), else walking or standing; blinking, fading (stealth,
   * a body going) and its colour (a hit's flash, a status). The dead lie still even while
   * the snapshot moves them: only `combat.revived` stands them up.
   */
  pose(entity: number, walking: boolean, sheet: boolean, out: Pose): void {
    out.opacity = 1;
    out.tint = NO_TINT;
    out.restart = false;
    let animation = walking ? 'walk' : 'idle';
    const b = this.bodies.get(entity);
    if (b) {
      if (b.deadAt >= 0) {
        animation = sheet ? 'die' : 'hurt';
        // A monster's body fades away; a player lies until it wakes up.
        if (this.isMonster(entity)) {
          const gone = this.clock - b.deadAt - FADE_AFTER_MS;
          if (gone > 0) out.opacity = Math.max(0, 1 - gone / FADE_MS);
        }
      } else if (b.action) {
        if (this.clock < b.action.until) {
          animation = b.action.animation;
          if (b.action.direction) out.direction = b.action.direction;
          if (b.action.fresh) {
            out.restart = true;
            b.action.fresh = false;
          }
        } else b.action = null;
      }
      if (this.clock < b.blinkUntil) out.opacity *= Math.floor(this.clock / 80) % 2 ? 0.35 : 0.9;
      // Stealth fades its holder for everyone; it never hides it (B5.4c).
      if (b.faded) out.opacity *= STEALTH_OPACITY;
      if (this.clock < b.flashUntil && !useUi.getState().reduceFlashes) out.tint = WHITE;
      else if (b.tint) out.tint = b.tint;
    }
    if (!sheet && !this.dollAnimations.has(animation)) animation = walking ? 'walk' : 'idle';
    out.animation = animation;
  }

  /** Whether an entity lies dead. */
  dead(entity: number): boolean {
    return (this.bodies.get(entity)?.deadAt ?? -1) >= 0;
  }

  // ---------------------------------------------------------------- messages

  private hit(m: {
    source: number;
    target: number;
    amount: number;
    critical: boolean;
    missed: boolean;
    blocked: boolean;
    hit: boolean;
    hp: number;
    maxHp: number;
  }): void {
    this.monsters.setHp(m.target, m.hp, m.maxHp);
    this.onHp(m.target, m.hp, m.maxHp);
    this.counts.hits++;
    // A miss shows only its number (B5.9); damage that is not a hit (a poison's tick) no
    // spark, flash or shake either.
    if (m.missed || !m.hit) return;
    const b = this.body(m.target);
    b.flashUntil = this.clock + FLASH_MS;
    const at = this.deps.where(m.target);
    if (at) {
      const key = m.blocked
        ? 'block'
        : m.critical
          ? 'crit'
          : (this.skillSprite(m.source, 'hit') ?? 'hit');
      if (this.play(key, at.x, at.y, at.z, CHEST, m.critical ? 14 : 8)) {
        this.counts.sparks++;
        b.sparks++;
      }
    }
    // Shake (design 18.5): taking a hit, and the player's own hits (a skill's own amount).
    if (m.target === this.you && this.you !== 0 && m.amount > 0) {
      this.shake.kick(m.critical ? 6 : 3);
      if (m.critical && !useUi.getState().reduceFlashes) {
        this.flashLeft = EDGE_FLASH_MS;
        this.counts.flashes++;
      }
    } else if (m.source === this.you && this.you !== 0) {
      const skill = this.recentCast(m.source);
      const own = skill ? this.skillLooks.get(skill)?.screenShake : undefined;
      this.shake.kick(own || (m.critical ? 2.5 : 1.2));
    }
  }

  private reaction(m: { target: number; flinchMs: number; blinkMs: number }): void {
    const b = this.body(m.target);
    if (m.blinkMs > 0) b.blinkUntil = this.clock + m.blinkMs;
    if (m.flinchMs > 0 && b.deadAt < 0) this.act(b, 'hurt', m.flinchMs, null);
  }

  private died(target: number): void {
    const b = this.body(target);
    if (b.deadAt >= 0) return;
    b.deadAt = this.clock;
    b.action = null;
    this.stopFx(b);
    this.counts.deaths++;
  }

  private revived(target: number): void {
    const b = this.bodies.get(target);
    if (!b || b.deadAt < 0) return;
    b.deadAt = -1;
    b.action = null;
    this.counts.revives++;
  }

  /** The player's own HP message says whether it lies dead (entering the world dead too). */
  private ownHealth(dead: boolean): void {
    if (this.you === 0) return;
    if (dead) this.died(this.you);
    else this.revived(this.you);
  }

  private swing(attacker: number, facing: number, animation: string): void {
    this.counts.swings++;
    // The player's own swing started at its key press; the server says which swing it is.
    if (attacker === this.you && this.you !== 0) {
      this.ownAnimation = animation || 'slash';
      if (this.clock - this.ownSwingAt < SWING_MS) {
        const own = this.bodies.get(attacker)?.action;
        if (own) own.animation = this.ownAnimation;
        return;
      }
    }
    const b = this.body(attacker);
    if (b.deadAt >= 0) return;
    // Each swing plays from its first frame, also when the last one has not ended.
    this.act(b, animation || 'slash', SWING_MS, directionOfAngle(facing));
  }

  private cast(m: {
    caster: number;
    skill: number;
    aimed: boolean;
    facing: number;
    windupMs: number;
    durationMs: number;
    animation: string;
  }): void {
    this.counts.casts++;
    this.lastCast.set(m.caster, { skill: m.skill, at: this.clock });
    const b = this.body(m.caster);
    if (b.deadAt >= 0) return;
    const look = this.skillLooks.get(m.skill);
    const ms = Math.min(MAX_CAST_MS, Math.max(350, m.windupMs + m.durationMs));
    this.act(
      b,
      m.animation || look?.animation || 'spellcast',
      ms,
      m.aimed ? directionOfAngle(m.facing) : null,
    );
    this.playSkill(m.caster);
  }

  /** A charged skill let go: its attack plays from the start, with its cast effect. */
  private released(caster: number, skill: number, animation = ''): void {
    this.counts.releases++;
    this.lastCast.set(caster, { skill, at: this.clock });
    const b = this.body(caster);
    if (b.deadAt >= 0) return;
    const look = this.skillLooks.get(skill);
    this.act(b, animation || look?.animation || 'slash', SWING_MS, b.action?.direction ?? null);
    this.playSkill(caster);
  }

  /**
   * A trigger fired (a proc, a counter): its cast effect on its holder, its hits drawn with
   * the skill's look, and against someone (a counter) a swing toward them.
   */
  private triggered(caster: number, skill: number, target: number): void {
    this.counts.triggers++;
    this.lastCast.set(caster, { skill, at: this.clock });
    this.playSkill(caster);
    if (target === 0) return;
    const b = this.body(caster);
    if (b.deadAt >= 0) return;
    const from = this.deps.where(caster);
    const to = this.deps.where(target);
    const direction =
      from && to && (from.x !== to.x || from.y !== to.y)
        ? directionOfAngle(Math.atan2(to.y - from.y, to.x - from.x))
        : null;
    this.act(b, this.skillLooks.get(skill)?.animation || 'slash', SWING_MS, direction);
  }

  /** Plays the cast effect a caster's recent skill names, at the caster. */
  private playSkill(caster: number): void {
    const key = this.skillSprite(caster, 'cast');
    const at = this.deps.where(caster);
    if (key && at) this.play(key, at.x, at.y, at.z, CHEST, 6);
  }

  /** The skill an entity cast lately, while its hits and projectiles still belong to it. */
  private recentCast(entity: number): number | undefined {
    const c = this.lastCast.get(entity);
    return c && this.clock - c.at < CAST_MEMORY_MS ? c.skill : undefined;
  }

  /** The effect a caster's recent skill names for an anchor, if any. */
  private skillSprite(entity: number, anchor: 'cast' | 'projectile' | 'hit'): string | undefined {
    const skill = this.recentCast(entity);
    const look = skill === undefined ? undefined : this.skillLooks.get(skill);
    const s = look?.sprites.find((x) => x.anchor === anchor && this.art.has(x.sprite));
    return s?.sprite;
  }

  private projectile(m: {
    id: number;
    owner: number;
    x: number;
    y: number;
    angle: number;
    speed: number;
  }): void {
    const known = this.flying.get(m.id);
    if (known) {
      // A bounce or homing turn: it flies on from here.
      known.x = m.x;
      known.y = m.y;
      known.z = this.deps.groundZ(m.x, m.y);
      known.angle = m.angle;
      known.speed = m.speed;
      known.from = this.clock;
      return;
    }
    let key =
      this.skillSprite(m.owner, 'projectile') ?? (this.isMonster(m.owner) ? 'slime-ball' : 'bolt');
    let effect = this.art.get(key);
    // Art that plays once would go out of sight in flight: the bolt flies instead.
    if (!effect?.art.loop) {
      key = 'bolt';
      effect = this.art.get(key);
    }
    if (!effect) return;
    const z = this.deps.groundZ(m.x, m.y);
    const fx = this.effects.play(effect.art, m.x, m.y, z, FLIGHT);
    this.flying.set(m.id, {
      fx,
      art: key,
      owner: m.owner,
      x: m.x,
      y: m.y,
      z,
      angle: m.angle,
      speed: m.speed,
      from: this.clock,
      light: effect.light,
      trailAt: 0,
    });
    this.counts.projectiles++;
  }

  private projectileEnd(m: { id: number; x: number; y: number; exploded: boolean }): void {
    const p = this.flying.get(m.id);
    if (p) {
      this.effects.stop(p.fx);
      this.flying.delete(m.id);
    }
    const z = this.deps.groundZ(m.x, m.y);
    if (m.exploded) {
      this.play('explosion', m.x, m.y, z, 0, 18);
      const own = this.deps.where(this.you);
      if (own && Math.hypot(own.x - m.x, own.y - m.y) < 320) this.shake.kick(4);
    } else if (p?.light != null) {
      // It fizzles out; what it hit shows its own spark (`combat.hit`).
      this.sparks.burst(m.x, m.y, z + FLIGHT, 4, p.light, 60, 300, 4);
    }
  }

  private telegraph(m: {
    id: number;
    x: number;
    y: number;
    facing: number;
    shape: number;
    a: number;
    b: number;
    delayMs: number;
    durationMs: number;
  }): void {
    this.telegraphs.show({
      id: m.id,
      x: m.x,
      y: m.y,
      z: this.deps.groundZ(m.x, m.y),
      facing: m.facing,
      // Combat's own list decodes its shape codes: one list for both ends.
      shape: TELEGRAPH_SHAPES[m.shape] ?? 'circle',
      a: m.a,
      b: m.b,
      delayMs: m.delayMs,
      durationMs: m.durationMs,
    });
    this.counts.telegraphs++;
  }

  private statusLooks(entity: number, statuses: StatusLook[]): void {
    const b = this.body(entity);
    b.statuses = statuses;
    this.stopFx(b);
    b.faded = statuses.some((s) => s.stealth);
    let tint: SpriteTint | null = null;
    for (const s of statuses) {
      const own = /^#[0-9a-fA-F]{6}$/.test(s.tint) ? parseInt(s.tint.slice(1), 16) : undefined;
      const colour = own ?? CATEGORY_TINTS[s.category];
      if (colour !== undefined) {
        tint = tintOf(colour, STATUS_TINT);
        break;
      }
    }
    if (!tint && statuses.some((s) => s.invincible)) tint = tintOf(INVINCIBLE_TINT, STATUS_TINT);
    b.tint = tint;
    if (statuses.length > 0) this.counts.statusLooks++;
  }

  private stopFx(b: Body): void {
    for (const f of b.fx) if (f.id >= 0) this.effects.stop(f.id);
    b.fx.length = 0;
  }

  /** Plays an effect with its particles and light; false when the art is missing. */
  private play(
    key: string,
    x: number,
    y: number,
    z: number,
    lift: number,
    particles: number,
  ): boolean {
    const effect = this.art.get(key);
    if (!effect) return false;
    this.effects.play(effect.art, x, y, z, lift);
    if (effect.light !== null) {
      this.sparks.burst(x, y, z + lift, particles, effect.light);
      this.sparks.flash(x, y, z + lift * 0.6, effect.light, effect.art.size * 1.6);
    }
    return true;
  }

  // ---------------------------------------------------------------- frames

  /**
   * One frame: effects, projectiles, telegraphs, particles, shake, statuses and tags. It
   * makes no objects: maps are walked with callbacks made once.
   */
  update(dtMs: number, width: number, height: number): void {
    this.clock += dtMs;
    const ui = useUi.getState();
    // Less shake is a quarter of it (owner, effect-comfort-settings).
    this.shake.scale = ui.reduceShake ? 0.25 : 1;
    this.shake.update(dtMs);
    const view = this.deps.stage.view;
    view.shake.x = this.shake.offset.x;
    view.shake.y = this.shake.offset.y;
    if (this.flying.size > 0) this.flying.forEach(this.fly);
    if (this.bodies.size > 0) this.bodies.forEach(this.follow);
    this.effects.update(dtMs);
    this.telegraphs.update(dtMs);
    this.sparks.setScale(height * this.deps.stage.renderer.getPixelRatio(), view.settings.fov);
    this.sparks.update(dtMs);
    if (this.flashLeft > 0) {
      this.flashLeft = Math.max(0, this.flashLeft - dtMs);
      this.flash.style.opacity = ui.reduceFlashes
        ? '0'
        : (this.flashLeft / EDGE_FLASH_MS).toFixed(2);
    }
    this.width = width;
    this.height = height;
    this.tags();
  }

  /** Where a projectile is this frame (reused: no objects per frame). */
  private readonly flyAt = { x: 0, y: 0, z: 0 };

  /** One projectile's frame: along its line, with a trail of sparks behind it. */
  private readonly fly = (p: Flying, id: number): void => {
    const ms = this.clock - p.from;
    const d = (p.speed * ms) / 1000;
    const at = this.flyAt;
    at.x = p.x + Math.cos(p.angle) * d;
    at.y = p.y + Math.sin(p.angle) * d;
    at.z = p.z;
    this.effects.moveTo(p.fx, at);
    if (p.light !== null && this.clock - p.trailAt > 45) {
      p.trailAt = this.clock;
      // Whole pixels: a spark is a few pixels wide, and whole numbers pass as they are.
      this.sparks.burst(Math.round(at.x), Math.round(at.y), p.z + FLIGHT, 1, p.light, 30, 320, 4);
      this.counts.trails++;
    }
    if (ms > MAX_FLIGHT_MS) {
      this.effects.stop(p.fx);
      this.flying.delete(id);
    }
  };

  /** Statuses' looping effects follow their holder; they start once it is drawn. */
  private readonly follow = (b: Body, entity: number): void => {
    if (b.statuses.length === 0 || b.deadAt >= 0) return;
    const at = this.deps.where(entity);
    if (!at) return;
    if (b.fx.length === 0) {
      // Not before the art is in: what came first starts then.
      if (!this.artReady) return;
      for (const s of b.statuses) {
        const effect = s.effect ? this.art.get(s.effect) : undefined;
        if (!effect) continue;
        const lift = ABOVE.has(s.effect) ? OVER_HEAD : CHEST - 6;
        b.fx.push({ id: this.effects.play(effect.art, at.x, at.y, at.z, lift), lift });
      }
      // Nothing to play (no art): marked so it is not tried every frame.
      if (b.fx.length === 0) b.fx.push({ id: -1, lift: 0 });
    }
    for (let i = 0; i < b.fx.length; i++) {
      const f = b.fx[i]!;
      if (f.id >= 0) this.effects.moveTo(f.id, at);
    }
  };

  /** Monsters' name tags and HP bars. */
  private tags(): void {
    if (this.monsters.size === 0 && this.overheads.count === 0) return;
    this.overheads.begin();
    this.monsters.forEach(this.tagOne);
    this.overheads.end();
  }

  private readonly tagOne = (info: MonsterInfo, entity: number): void => {
    const at = this.deps.where(entity);
    if (at) this.overheads.show(entity, this.tagOf(entity, info, at), this.width, this.height);
  };

  /** The player's target (the target ring, B5.5): its bar shows. */
  target = 0;

  private readonly tag = {
    x: 0,
    y: 0,
    z: 0,
    text: '',
    hp: 1,
    bar: false,
    height: 56,
    boss: false,
    dead: false,
    nameHidden: false,
  };

  private tagOf(
    entity: number,
    info: MonsterInfo,
    at: { x: number; y: number; z: number },
  ): typeof this.tag {
    const s = this.tag;
    s.x = at.x;
    s.y = at.y;
    s.z = at.z;
    // Worked out once per `mobs.info` (or `summons.info`), not every frame.
    info.tag ??= t(info.kind === 'summon' ? 'summons.tag' : 'mobs.tag', {
      level: info.level,
      name: info.name ? t(info.name) : '',
    }).trim();
    s.text = info.tag;
    // The player may turn monsters' names off; the HP bar stays (B7.6b).
    s.nameHidden = !nameShown(useUi.getState(), 'monsters');
    s.hp = info.maxHp > 0 ? info.hp / info.maxHp : 1;
    s.boss = info.rank !== 'normal';
    s.bar = info.hp < info.maxHp || s.boss || this.target === entity;
    s.height = this.monsters.height(entity);
    s.dead = this.dead(entity);
    return s;
  }

  /**
   * An entity left the screen: its effects stop and what the fight kept of it goes. Which
   * monster it is stays a little (`sweep`): the server tells that only once per sight.
   */
  forget(entity: number): void {
    const b = this.bodies.get(entity);
    if (b) this.stopFx(b);
    this.bodies.delete(entity);
    this.lastCast.delete(entity);
  }

  /**
   * About once a second: what stayed off the screen for `MISSED_SWEEPS` sweeps in a row is
   * forgotten (bodies the map's messages made for entities never drawn, monsters killed
   * out of view; entity ids are never reused), and casts too old to matter.
   */
  sweep(present: (entity: number) => boolean): void {
    this.present = present;
    if (this.bodies.size > 0) this.bodies.forEach(this.sweepBody);
    if (this.lastCast.size > 0) this.lastCast.forEach(this.sweepCast);
    this.monsters.sweep(present);
  }

  private present: (entity: number) => boolean = () => true;

  private readonly sweepBody = (b: Body, entity: number): void => {
    if (this.present(entity) || entity === this.you) b.missed = 0;
    else if (++b.missed >= MISSED_SWEEPS) {
      this.stopFx(b);
      this.bodies.delete(entity);
    }
  };

  private readonly sweepCast = (c: { at: number }, entity: number): void => {
    if (this.clock - c.at >= CAST_MEMORY_MS) this.lastCast.delete(entity);
  };

  /**
   * A map change: what plays on the ground goes. What the server said of the entities
   * (monsters, statuses) stays, for the ones on the new map may have come already.
   */
  clear(): void {
    this.effects.clear();
    this.sparks.clear();
    this.telegraphs.clear();
    this.flying.clear();
    for (const b of this.bodies.values()) {
      b.fx.length = 0;
      b.action = null;
    }
    this.overheads.clear();
    this.shake.stop();
    this.deps.stage.view.shake.x = 0;
    this.deps.stage.view.shake.y = 0;
  }

  /** Leaving the world: everything goes. */
  reset(): void {
    this.detach();
    this.stopAttackKey?.();
    this.stopAttackKey = undefined;
    this.clear();
    this.bodies.clear();
    this.monsters.clear();
    this.lastCast.clear();
    this.you = 0;
    this.target = 0;
  }

  /** What the fight shows now and has shown (tests, debugging). */
  get stats() {
    let acting = 0;
    let tinted = 0;
    let faded = 0;
    let looping = 0;
    for (const b of this.bodies.values()) {
      if (b.action && this.clock < b.action.until) acting++;
      if (b.tint) tinted++;
      if (b.faded) faded++;
      looping += b.fx.filter((f) => f.id >= 0).length;
    }
    return {
      ...this.counts,
      monsters: this.monsters.size,
      bodies: this.bodies.size,
      acting,
      tinted,
      faded,
      looping,
      effects: this.effects.size,
      particles: this.sparks.count,
      flying: this.flying.size,
      flyingArt: [...this.flying.values()].map((p) => p.art),
      telegraphsShown: this.telegraphs.size,
      shake: { kicks: this.shake.kicks, peak: this.shake.peak, scale: this.shake.scale },
      tags: this.overheads.count,
      bars: this.overheads.barCount,
    };
  }

  /** The pose an entity has now (tests, debugging). */
  bodyOf(entity: number) {
    const b = this.bodies.get(entity);
    return (
      b && {
        action: b.action && this.clock < b.action.until ? b.action.animation : null,
        dead: b.deadAt >= 0,
        blinking: this.clock < b.blinkUntil,
        tint: b.tint,
        faded: b.faded,
        sparks: b.sparks,
        statuses: b.statuses.map((s) => s.key),
      }
    );
  }
}
